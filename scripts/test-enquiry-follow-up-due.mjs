import assert from 'node:assert/strict';
import {isFollowUpDue,prioritizeFollowUps,isVacancyMatch} from '../src/utils/enquiryMatches.js';

const today='2026-12-23';
const rows=[
  {id:'exactLater',match_kind:'free',target_date:'2027-01-02',follow_on:'2026-12-20'},
  {id:'partialEarly',match_kind:'partial',target_date:'2026-12-28',follow_on:'2026-12-25'},
  {id:'noneLater',match_kind:null,target_date:'2027-01-11',follow_on:'2026-12-21'},
  {id:'alternativeTieOverdue',match_kind:'alternative',target_date:'2026-12-28',follow_on:'2026-12-22'},
  {id:'stagedPast',match_kind:'staged',target_date:'2026-12-22',follow_on:'2026-12-24'},
  {id:'exactTieOverdue',match_kind:'notice',target_date:'2026-12-28',follow_on:'2026-12-19'},
  {id:'noDateMatch',match_kind:'free',target_date:null,follow_on:'2026-12-20'},
  {id:'noneTie',match_kind:null,target_date:'2026-12-26',follow_on:'2026-12-24'},
  {id:'noneDueToday',match_kind:null,target_date:'2026-12-26',follow_on:'2026-12-23'},
  {id:'noneOverdue',match_kind:null,target_date:'2026-12-26',follow_on:'2026-12-21'},
  {id:'nonePast',match_kind:null,target_date:'2026-12-20',follow_on:null},
  {id:'noneMissing',match_kind:null,follow_on:'2026-12-19'},
  {id:'noneEmpty',match_kind:null,target_date:'',follow_on:null},
];
const ids=items=>items.map(item=>item.id);
const matched=rows.filter(isVacancyMatch);
const waiting=rows.filter(row=>!isVacancyMatch(row));
const snapshot=JSON.stringify(rows);
assert.deepEqual(ids(prioritizeFollowUps(matched,today)),['stagedPast','alternativeTieOverdue','exactTieOverdue','partialEarly','exactLater','noDateMatch']);
assert.deepEqual(ids(prioritizeFollowUps(waiting,today)),['nonePast','noneOverdue','noneTie','noneDueToday','noneLater','noneMissing','noneEmpty']);
assert.deepEqual(ids(matched),['exactLater','partialEarly','alternativeTieOverdue','stagedPast','exactTieOverdue','noDateMatch']);
assert.equal(isFollowUpDue(rows[0],today),true);
assert.equal(isFollowUpDue(rows[1],today),false);
assert.equal(isFollowUpDue(rows[8],today),true);
assert.equal(isFollowUpDue(rows[10],today),false);
assert.equal(isFollowUpDue(rows[1],'2026-12-25'),true);
assert.deepEqual(ids(prioritizeFollowUps([],today)),[]);
assert.equal(JSON.stringify(rows),snapshot);
console.log('Enquiry joining-date ordering and due-follow-up regression passed');
