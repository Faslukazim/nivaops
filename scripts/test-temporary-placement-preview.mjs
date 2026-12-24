import assert from 'node:assert/strict';
import test from 'node:test';
import { previewTemporaryPlacement, canReviewTemporaryPlacement } from '../src/utils/temporaryPlacementPreview.js';
const today = '2026-12-24';
const property = { id:'p1' };
const original = { id:'original', status:'occupied', bed_number:'1', tenant:{}, occupancy:{status:'active',notice_end_date:'2026-12-26'},
  booking:{ id:'originalBooking', status:'pending', expected_join_date:'2026-12-27',advance_amount:4500 }};
const future = { id:'future', status:'pending', expected_join_date:'2027-01-07', advance_amount:4000 };
const conditional = {id:'conditional',status:'occupied',bed_number:'4',tenant:{},occupancy:{status:'active',notice_end_date:'2026-12-23'},booking:future};
const free = {id:'free',status:'available',bed_number:'2'};
const reserved = {id:'reserved',status:'reserved',bed_number:'3',booking:future};
const room = { id:'room', property, room_number:'G3',status:'active',capacity:4,beds:[original]};
const rooms = [room, { id:'temp',property,room_number:'S4',status:'active',capacity:4,beds:[conditional,free,reserved]}];
const preview = (transferDay, input=rooms, originalBed=original) => previewTemporaryPlacement({originalBed,originalRoom:room,rooms:input,transferDay,today});
test('read-only potential beds retain original confirmed booking and future booking', () => {
  const before=JSON.stringify(rooms);
  const result=preview('2026-12-31');
  assert.deepEqual(result.candidates.map(c=>c.bedId),['free','reserved','conditional']);
  assert.equal(result.candidates[2].status,'checkout_required');
  assert.equal(result.candidates[2].nextArrival,'2027-01-07');
  assert.equal(JSON.stringify(rooms),before);
});
test('future booking on transfer day or earlier excludes temporary bed', () => {
  assert.deepEqual(preview('2027-01-07').candidates.map(c=>c.bedId),['free']);
});
test('invalid dates, non-confirmed or stale booking excluded', () => {
  for (const date of ['2026-12-27','2026-02-30',null]) assert.equal(preview(date).candidates.length,0);
  for (const b of [{...original.booking,hold_until:'2026-12-28T00:00:00Z'},{...original.booking,payment_submission:{}},{...original.booking,advance_amount:0},{...original.booking,expected_join_date:'2026-12-23'}]) {
    const orig={...original,booking:b}; assert.equal(canReviewTemporaryPlacement(orig,today),false);assert.equal(preview('2026-12-31',rooms,orig).candidates.length,0);
  }
});
test('exclude unsafe occupancy, short stays, property, booking proof, late notices and invalid bed capacity', () => {
  const unsafe=[
    {...conditional,id:'late',occupancy:{status:'active',notice_end_date:'2026-12-27'}},
    {...free,id:'short',shortStay:{}},
    {...free,id:'untracked-occupancy',occupancy:{status:'active'}},
    {...reserved,id:'proof',booking:{...future,payment_submission:{}}},
    {...free,id:'beyond-capacity',bed_number:'9'},
    {...reserved,id:'hold',booking:{...future,hold_until:'2026-12-29'}},
    {...free,id:'mismatch',booking:future},
  ];
  const result=preview('2026-12-31',[{...room,beds:unsafe},{...room,property:{id:'p2'},beds:[free]}]);
  assert.equal(result.candidates.length,0);
});
test('cannot propose move into original bed on the recorded departure day',()=>{
  assert.equal(preview('2026-12-31',rooms,{...original,occupancy:{status:'active',notice_end_date:'2026-12-31'}}).candidates.length,0);
});
test('changed original departure or arrival invalidates old plan; checked-out original hides review', () => {
  const movedDeparture={...original,occupancy:{status:'active',notice_end_date:'2027-01-02'}};
  assert.equal(preview('2026-12-31',rooms,movedDeparture).candidates.length,0);
  const movedArrival={...original,booking:{...original.booking,expected_join_date:'2027-01-02'}};
  assert.equal(preview('2026-12-31',rooms,movedArrival).candidates.length,0);
  const noLongerOccupied={...original,status:'reserved',tenant:null,occupancy:null};
  assert.equal(canReviewTemporaryPlacement(noLongerOccupied,today),false);
  // If the original guest’s transfer date moves to the candidate's next
  // booked arrival, rechecking removes the candidate rather than relabeling it as free.
  const later=preview('2027-01-07',rooms,movedArrival);
  assert.deepEqual(later.candidates.map(x=>x.bedId),['free']);
});
test('unknown room capacity is never treated as a candidate', ()=>{
  assert.equal(preview('2026-12-31',[{...room,capacity:undefined,beds:[free]}]).candidates.length,0);
});
