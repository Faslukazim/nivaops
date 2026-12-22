import test from 'node:test';
import assert from 'node:assert/strict';
import {nextTenantPanel} from '../src/utils/tenantPanels.js';
test('opening announcements or enquiries closes the other without losing the new panel',()=>{
  let panel=nextTenantPanel('','announcements',true);
  assert.equal(panel,'announcements');
  panel=nextTenantPanel(panel,'enquiries',true);
  assert.equal(panel,'enquiries');
  assert.equal(nextTenantPanel(panel,'announcements',false),'enquiries');
  panel=nextTenantPanel(panel,'announcements',true);
  assert.equal(panel,'announcements');
  assert.equal(nextTenantPanel(panel,'enquiries',false),'announcements');
  assert.equal(nextTenantPanel(panel,'announcements',false),'');
});
