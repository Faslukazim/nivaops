import {useState} from 'react';
import {Eye,EyeOff,CheckCircle2} from 'lucide-react';
import {Btn} from './components/ui';
import {NivaLogo} from './components/NivaLogo';
import {setRecoveredPassword} from './services/authService';
import {NEW_PASSWORD_MIN,passwordIssue} from './utils/authRecovery';
export default function PasswordRecoveryPage({email,onFinish,onCancel}){
  const [password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[show,setShow]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[changed,setChanged]=useState(false);
  async function save(e){
    e.preventDefault();if(busy||changed)return;
    const issue=passwordIssue(password,confirmation);if(issue){setError(issue);return;}
    setBusy(true);setError('');
    try{await setRecoveredPassword(password);setPassword('');setConfirmation('');setChanged(true);await onFinish();}
    catch(err){setError(err?.status===429?'Too many attempts. Try again shortly.':'Could not update your password. Request a fresh reset link or retry.');}
    finally{setBusy(false);}
  }
  const field='min-h-12 w-full rounded-xl border border-border px-3 pr-12 text-base text-ink focus:outline-none focus:ring-2 focus:ring-tint/20';
  return <main className="min-h-screen today-deck grid place-items-center p-4"><div className="w-full max-w-sm rounded-[22px] border border-border bg-white p-6 space-y-4 shadow-card">
    <NivaLogo size={48} className="mx-auto"/><header className="text-center"><h1 className="font-display text-[28px] font-bold tracking-tight">{changed?'Password changed':'Set a new password'}</h1>
    {email&&<p className="mt-1 text-sm text-slate2 break-words">{email}</p>}</header>
    {error&&<p role="alert" className="rounded-xl border border-coral/30 bg-coral/5 p-3 text-sm text-coral">{error}</p>}
    {changed?<div className="space-y-3 text-sm"><p className="flex gap-2"><CheckCircle2 size={18} className="text-leaf shrink-0"/>Your password has been updated. Sign in again to continue.</p><Btn className="w-full justify-center" onClick={onFinish}>Return to sign in</Btn></div>:<form className="space-y-3" onSubmit={save}>
      <p className="text-xs text-slate2">Use at least {NEW_PASSWORD_MIN} characters. Resetting will sign out other sessions.</p>
      <label className="block text-xs font-semibold text-slate2">New password<div className="relative mt-1"><input type={show?'text':'password'} required minLength={NEW_PASSWORD_MIN} maxLength={128} autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} className={field}/><button type="button" aria-label={show?'Hide new password':'Show new password'} aria-pressed={show} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate2" onClick={()=>setShow(v=>!v)}>{show?<EyeOff size={18}/>:<Eye size={18}/>}</button></div></label>
      <label className="block text-xs font-semibold text-slate2">Confirm new password<input type={show?'text':'password'} required autoComplete="new-password" value={confirmation} onChange={e=>setConfirmation(e.target.value)} className={field+' mt-1 !pr-3'}/></label>
      <Btn type="submit" className="min-h-11 w-full justify-center" disabled={busy}>{busy?'Updating…':'Update password'}</Btn><Btn type="button" variant="secondary" disabled={busy} className="w-full min-h-11 justify-center" onClick={onCancel}>Cancel and sign out</Btn>
    </form>}
  </div></main>;
}
