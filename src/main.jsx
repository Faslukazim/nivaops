import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import './polish.css';

function HelloScreen() {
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

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HelloScreen />
  </React.StrictMode>,
);
