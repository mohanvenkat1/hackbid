import { useEffect, useState } from 'react';
import LoginScreen from './components/LoginScreen';
import MasterDashboard from './components/MasterDashboard';
import ParticipantConsole from './components/ParticipantConsole';
import { apiRequest } from './lib/api';
import { createAuctionSocket } from './lib/socket';

const TOKEN_STORAGE_KEY = 'hackbid_jwt';

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [user, setUser] = useState(null);
  const [hydrating, setHydrating] = useState(Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)));
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    if (socket) socket.disconnect();
    setSocket(null);
    setConnected(false);
    setToken('');
    setUser(null);
  };

  useEffect(() => {
    if (!token) {
      setHydrating(false);
      return;
    }

    let cancelled = false;
    apiRequest('/api/auth/me', { token })
      .then((data) => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken('');
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !user) return undefined;

    const s = createAuctionSocket(token);
    setSocket(s);

    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);

    return () => {
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [token, user?.teamId]);

  const handleLoginSuccess = (newToken, newUser) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  };

  if (hydrating) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Restoring auction session...
      </div>
    );
  }

  if (!token || !user) {
    return <LoginScreen onSuccess={handleLoginSuccess} />;
  }

  if (user.role === 'MASTER') {
    return (
      <MasterDashboard
        token={token}
        socket={socket}
        connected={connected}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <ParticipantConsole
      token={token}
      initialUser={user}
      socket={socket}
      connected={connected}
      onLogout={handleLogout}
    />
  );
}
