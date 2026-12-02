import { useState } from 'react';
import { Btn } from '../components/ui';
import { ActionRow, ActionSheet, Field, ManagerStatus, PageTitle, RowList, inputClass } from './ui';
import { displayDay } from './datesMoney';

const SOURCES = [
  { value:'maps',label:'Google Maps' },{ value:'olx',label:'OLX' },
  { value:'walk_in',label:'Walk-in' },{ value:'other',label:'Other' },
];

export function LeadsScreen({ data, property, showAction, goBack }) {
  const [search, setSearch] = useState('');
  const visible = data.leads.filter(item => (!item.property_id || item.property_id === property.id)
    && `${item.name} ${item.phone}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <Btn onClick={goBack}>Back to Home</Btn>
      <PageTitle title="Enquiries" action={<Btn variant="primary" className="min-h-11" onClick={() => showAction('lead_edit')}>Add enquiry</Btn>} />
      <input type="search" placeholder="Name or phone" aria-label="Search enquiries" className={inputClass}
        value={search} onChange={event => setSearch(event.target.value)} />
      <RowList label="Enquiry list" empty="No enquiries match.">
        {visible.map(item => {
          const followUp = item.follow_up_on && item.follow_up_on <= data.today && !['booked','closed'].includes(item.status);
          return <ActionRow key={item.id} title={item.name}
            detail={`${SOURCES.find(source => source.value === item.source)?.label ?? 'Other'}${item.follow_up_on ? ` · Follow up ${displayDay(item.follow_up_on)}` : ''}`}
            status={<ManagerStatus label={followUp ? 'Due today' : item.status[0].toUpperCase()+item.status.slice(1)} />}
            onClick={() => showAction('lead',item)} />;
        })}
      </RowList>
    </div>
  );
}

export function LeadAction({ kind, item, property, properties, save, showAction, onClose }) {
  if (kind === 'lead') {
    return (
      <ActionSheet title={item.name} subtitle={SOURCES.find(source => source.value === item.source)?.label} onClose={onClose}>
        {item.move_in_on && <p className="text-sm">Preferred move-in {displayDay(item.move_in_on)}</p>}
        {item.room_preference && <p className="text-sm">{item.room_preference}</p>}
        {item.note && <p className="text-sm text-slate2">{item.note}</p>}
        <div className="flex gap-2">
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-border text-sm font-semibold" href={`tel:${item.phone}`}>Call</a>
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-leaf/30 text-sm font-semibold text-green-hover"
            href={`https://wa.me/${item.phone.replace(/\D/g,'')}`} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>
        {item.status !== 'booked' && <Btn variant="secondary" onClick={() => showAction('lead_edit',item)}>Edit enquiry</Btn>}
        {['new','contacted'].includes(item.status) && <Btn variant="primary" className="min-h-11 w-full" onClick={() => showAction('reserve',{ lead:item })}>Reserve a bed</Btn>}
      </ActionSheet>
    );
  }
  return (
    <ActionSheet title={item ? 'Edit enquiry' : 'Add enquiry'} onClose={onClose}
      onSave={form => save('lead',{ ...form,lead_id:item?.id ?? null,move_in_on:form.move_in_on || null,follow_up_on:form.follow_up_on || null })}>
      <Field label="Name" name="name" defaultValue={item?.name ?? ''} />
      <Field label="Mobile number" name="phone" type="tel" defaultValue={item?.phone ?? ''} />
      <Field label="Source" name="source" defaultValue={item?.source ?? 'maps'} options={SOURCES} />
      <Field label="Preferred property" name="property_id" required={false} defaultValue={item ? item.property_id ?? '' : property.id}
        options={[{value:'',label:'Any property'},...properties.map(place => ({ value:place.id,label:place.name }))]} />
      <Field label="Room preference" name="room_preference" required={false} defaultValue={item?.room_preference ?? ''} />
      <Field label="Preferred move-in" name="move_in_on" type="date" required={false} defaultValue={item?.move_in_on ?? ''} />
      <Field label="Follow-up date" name="follow_up_on" type="date" required={false} defaultValue={item?.follow_up_on ?? ''} />
      <Field label="Status" name="status" defaultValue={item?.status ?? 'new'} options={[
        { value:'new',label:'New' },{ value:'contacted',label:'Contacted' },{ value:'closed',label:'Closed' },
      ]} />
      <Field label="Notes" name="note" type="textarea" required={false} defaultValue={item?.note ?? ''} />
    </ActionSheet>
  );
}
