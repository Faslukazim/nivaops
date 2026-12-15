import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import BookingPortal from './BookingPortal'
import Root from './Root.jsx';
import { ToastProvider } from './lib/toast.jsx';
import './styles.css';
import './polish.css';

function SplashScreen() {
  const [showApp, setShowApp] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowApp(true), 2000);
    return () => clearTimeout(timer);
  }, []);

  if (showApp) {
    return (
      <ToastProvider>
        <Root />
      </ToastProvider>
    );
  }

  return (
    <div style={{
      width: '100%',
      height: '100vh',
      backgroundColor: '#000000',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      margin: 0,
      padding: 0,
    }}>
      <h1 style={{
        color: '#ffffff',
        fontSize: '48px',
        fontWeight: 'bold',
        fontFamily: 'Arial, sans-serif',
      }}>
        hello
      </h1>
    </div>
  );
}

const bookingHost = location.hostname === 'book.staybhostels.in';
if (!bookingHost && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {bookingHost || ['/book','/book/'].includes(location.pathname) ? <BookingPortal/> : <SplashScreen />}
  </React.StrictMode>,
);
