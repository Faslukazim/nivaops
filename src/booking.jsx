import Payment from './Payment'
import { createRoot } from 'react-dom/client'
import BookingPortal from './BookingPortal'
import './styles.css'

const token=new URLSearchParams(location.search).get('pay')
if(token!==null)document.title='StayB · Payment'
createRoot(document.getElementById('root')).render(token!==null?<Payment token={token}/>:<BookingPortal />)
