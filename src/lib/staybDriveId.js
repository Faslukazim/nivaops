import { supabase } from './supabase'

export const stayBOrg = 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'
// StayB sensitive uploads must not fall back to Supabase Storage.
// Compatibility export for historical read routing; no build-time write flag.
export const driveShortStayEnabled = true
export const staybDriveRecoveryMessage = "Could not confirm the ID upload. Retry with the same file and details, or contact StayB. Do not upload it anywhere else."
export const staybDriveRefreshMessage = "Please reopen this form to get the latest version, then choose the same ID file. If you already submitted, contact StayB before trying again."

export async function callStaybDriveId(op, id, extra = {}) {
  const result = await supabase.functions.invoke('stayb-drive-id', { body: { ...extra, op, id } })
  if (!result.error && result.data) return result.data
  const code = await result.error?.context?.json?.().then(value => value.code).catch(() => null)
  if (code === 'refresh_form') throw Object.assign(new Error(staybDriveRefreshMessage), { code: '55000' })
  if (code === 'existing_booking') throw Object.assign(new Error('Existing booking enquiry'), { code: 'PST01' })
  if (code === 'duplicate') throw Object.assign(new Error('Already requested'), { code: '23505' })
  if (code === 'invalid') throw Object.assign(new Error('Invalid request'), { code: '22023' })
  if (code === 'missing') return null
  if (code === 'busy') throw Object.assign(new Error('Upload in progress'), { code })
  throw Object.assign(new Error(staybDriveRecoveryMessage), { code: 'unavailable' })
}

const idTypes = ['image/jpeg','image/png','image/webp','application/pdf']
const maxIdBytes = 5 * 1024 * 1024
export function encodeShortStayId(file) {
  if (!file?.size || file.size>maxIdBytes || (file.type && !idTypes.includes(file.type))) {
    return Promise.reject(Error('Choose a JPG, PNG, WebP or PDF up to 5 MB.'))
  }
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(Error('Could not read the ID file. Choose it again.'))
    reader.readAsDataURL(file)
  })
}

const staffAttempts = new WeakMap()
export async function storeStaybStaffId(kind, target, file, details = {}) {
  const key = JSON.stringify([kind, target, details])
  let attempts = staffAttempts.get(file)
  if (!attempts) { attempts = new Map(); staffAttempts.set(file, attempts) }
  if (!attempts.has(key)) attempts.set(key, crypto.randomUUID())
  const proof = await encodeShortStayId(file)
  return callStaybDriveId('staff-submit', attempts.get(key), {kind, target, details, proof})
}
export function staffDriveId(path) {
  const prefix = [stayBOrg + '/drive-id/',stayBOrg + '/monthly-id/'].find(p=>path?.startsWith(p))
  if (!prefix) return null
  const id = path.slice(prefix.length)
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ? id : null
}
export async function readStaybStaffId(path) {
  const id = staffDriveId(path)
  if (!id) return null
  const file = await callStaybDriveId(path.startsWith(stayBOrg+'/monthly-id/')?'monthly-read':'staff-read', id)
  return file ? new Blob([Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))], {type:file.type}) : null
}
