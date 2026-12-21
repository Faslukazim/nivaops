import { supabase } from './supabase'

export const driveShortStayEnabled = import.meta.env.VITE_STAYB_SHORT_DRIVE_PREVIEW === 'true'

export async function callStaybDriveId(op, id, extra = {}) {
  const result = await supabase.functions.invoke('stayb-drive-id', { body: { ...extra, op, id } })
  if (!result.error && result.data) return result.data
  const code = await result.error?.context?.json?.().then(value => value.code).catch(() => null)
  if (code === 'duplicate') throw Object.assign(new Error('Already requested'), { code: '23505' })
  if (code === 'invalid') throw Object.assign(new Error('Invalid request'), { code: '22023' })
  if (code === 'missing') return null
  if (code === 'busy') throw Object.assign(new Error('Upload in progress'), { code })
  throw new Error('Could not complete the ID request.')
}
