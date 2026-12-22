// Only the top-level tenant work panels are exclusive. Ignore delayed close
// events from the panel that has just been replaced by another open panel.
export function nextTenantPanel(current,panel,open){
  return open?panel:current===panel?'':current;
}
