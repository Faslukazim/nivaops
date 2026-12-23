import assert from 'node:assert/strict';
import {isFollowUpDue,prioritizeFollowUps,isVacancyMatch} from '../src/utils/enquiryMatches.js';

const today='2026-12-23';
const rows=[
  {id:'exact',match_kind:'free',follow_on:'2026-12-25'},
  {id:'partialDue',match_kind:'partial',follow_on:'2026-12-21'},
  {id:'noneDue',match_kind:null,follow_on:'2026-12-23'},
  {id:'alternativeDue',match_kind:'alternative',follow_on:'2026-12-22'},
  {id:'staged',match_kind:'staged',follow_on:'2026-12-24'},
  {id:'noneLater',match_kind:null,follow_on:'2027-01-11'},
  {id:'noneEarlier',match_kind:null,follow_on:'2026-12-26'},
  {id:'noDate',match_kind:null,follow_on:null},
];
const ids=items=>items.map(item=>item.id);
const matched=rows.filter(isVacancyMatch);
const waiting=rows.filter(row=>!isVacancyMatch(row));
assert.deepEqual(ids(prioritizeFollowUps(matched,today)),['partialDue','alternativeDue','exact','staged']);
assert.deepEqual(ids(prioritizeFollowUps(waiting,today,{sortUpcoming:true})),['noneDue','noneEarlier','noneLater','noDate']);
assert.deepEqual(ids(matched),['exact','partialDue','alternativeDue','staged']);
assert.equal(isFollowUpDue(rows[1],today),true); // overdue
assert.equal(isFollowUpDue(rows[2],today),true); // due today in IST
assert.equal(isFollowUpDue(rows[0],today),false);
assert.equal(isFollowUpDue(rows[7],today),false);
assert.equal(isFollowUpDue(rows[0],'2026-12-25'),true);
assert.deepEqual(ids(prioritizeFollowUps([],today)),[]);
console.log('Enquiry due-follow-up regression passed');
