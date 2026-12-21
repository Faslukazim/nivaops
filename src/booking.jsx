import Payment from './Payment'
import { createRoot } from 'react-dom/client'
import BookingPortal from './BookingPortal'
import ShortStayAdmission from './ShortStayAdmission'
import ShortStayRequest from './ShortStayRequest'
import MonthlyStayAdmission from './MonthlyStayAdmission'
import './styles.css'

const query=new URLSearchParams(location.search)
const token=query.get('pay')
const shortStay=token===null && query.get('stay')==='short'
const monthlyStay=token===null && query.get('stay')==='monthly'
if(monthlyStay)document.title='StayB · Monthly admission'
const invitation=shortStay&&Boolean(location.hash)
if(shortStay)document.title=invitation?'StayB · Short-stay admission':'StayB · Short-stay booking'
if(token!==null)document.title='StayB · Payment'
createRoot(document.getElementById('root')).render(token!==null?<Payment token={token}/>:monthlyStay?<MonthlyStayAdmission/>:shortStay?(invitation?<ShortStayAdmission />:<ShortStayRequest />):<BookingPortal />)
