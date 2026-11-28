import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import Login from './screens/Login.jsx';
import Dashboard from './screens/Dashboard.jsx';

export default function App() {
  const [admin, setAdmin] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { api.me().then(setAdmin).catch(() => {}).finally(() => setReady(true)); }, []);
  if (!ready) return <p style={{ textAlign: 'center', marginTop: 80 }}>Loading...</p>;
  if (!admin) return <Login onLogin={setAdmin} />;
  return <Dashboard admin={admin} onLogout={() => { api.logout(); setAdmin(null); }} />;
}
