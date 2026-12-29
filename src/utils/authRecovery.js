const RECOVERY_MARKER='nivaops-password-recovery-user';
export const NEW_PASSWORD_MIN=10;
export function captureAuthRedirect(location){
  const hash=new URLSearchParams((location?.hash||'').replace(/^#/,''));
  const query=new URLSearchParams(location?.search||'');
  const type=hash.get('type')||query.get('type');
  const recoveryToken=type==='recovery'?hash.get('access_token'):null;
  return {
    recovery:type==='recovery',
    linkError:Boolean(hash.get('error')||hash.get('error_code')||query.get('error')||query.get('error_code')),
    matchesRecoverySession:session=>Boolean(recoveryToken&&session?.user?.id&&session.access_token===recoveryToken),
  };
}
export function getRecoveryMarker(){try{return sessionStorage.getItem(RECOVERY_MARKER)||null;}catch{return null;}}
export function rememberRecovery(user){try{if(user)sessionStorage.setItem(RECOVERY_MARKER,user);}catch{/* private browsing */}}
export function clearRecoveryMarker(){try{sessionStorage.removeItem(RECOVERY_MARKER);}catch{/* no storage */}}
export function passwordIssue(password,confirmation){
  if(password.length<NEW_PASSWORD_MIN)return `Use at least ${NEW_PASSWORD_MIN} characters.`;
  if(password.length>128)return 'Use at most 128 characters.';
  if(password!==confirmation)return 'Passwords do not match.';
  return '';
}

export function temporaryPassword(){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return 'Aa7!'+Array.from(crypto.getRandomValues(new Uint8Array(18)),n=>alphabet[n&63]).join('');
}
