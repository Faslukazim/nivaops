import React from 'react';
import ReactDOM from 'react-dom/client';
import BookingPortal from './BookingPortal';
import Root from './Root.jsx';
import { ToastProvider } from './lib/toast.jsx';
import './styles.css';
import './polish.css';

const bookingHost = location.hostname === 'book.staybhostels.in';
if (!bookingHost && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {bookingHost || ['/book','/book/'].includes(location.pathname) ? <BookingPortal/> : <ToastProvider><Root /></ToastProvider>}
  </React.StrictMode>,
);
