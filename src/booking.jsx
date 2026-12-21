import Payment from './Payment'
import { createRoot } from 'react-dom/client'
import BookingPortal from './BookingPortal'
import ShortStayAdmission from './ShortStayAdmission'
import './styles.css'

const query=new URLSearchParams(location.search)
const token=query.get('pay')
const shortStay=token===null && query.get('stay')==='short'
if(shortStay)document.title='StayB · Short-stay admission'
if(token!==null)document.title='StayB · Payment'
createRoot(document.getElementById('root')).render(token!==null?<Payment token={token}/>:shortStay?<ShortStayAdmission />:<BookingPortal />)
