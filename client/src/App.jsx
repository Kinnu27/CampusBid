import { Link, NavLink, Route, Routes, Navigate, useNavigate } from 'react-router-dom';
import { useAuth, useToasts } from './store.js';
import Browse from './pages/Browse.jsx';
import ItemPage from './pages/ItemPage.jsx';
import Create from './pages/Create.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Auth from './pages/Auth.jsx';
import Profile from './pages/Profile.jsx';
import Orders from './pages/Orders.jsx';
import OrderPage from './pages/OrderPage.jsx';
import Admin from './pages/Admin.jsx';

function Guard({ children }) {
  const user = useAuth((s) => s.user);
  return user ? children : <Navigate to="/login" replace />;
}

export default function App() {
  const { user, logout } = useAuth();
  const toasts = useToasts((s) => s.toasts);
  const nav = useNavigate();
  return (
    <>
      <header className="nav">
        <Link to="/" className="logo">Campus<span>Bid</span></Link>
        <nav>
          <NavLink to="/">Browse</NavLink>
          {user && <NavLink to="/sell">Sell</NavLink>}
          {user && <NavLink to="/orders">Orders</NavLink>}
          {user && <NavLink to="/dashboard">Dashboard</NavLink>}
          {user?.isAdmin && <NavLink to="/admin">Admin</NavLink>}
        </nav>
        <div className="who">
          {user ? (<><Link to="/profile">{user.name}</Link><button className="ghost" onClick={() => { logout(); nav('/'); }}>Log out</button></>)
                : (<><Link className="ghost btn" to="/login">Log in</Link><Link className="btn" to="/register">Sign up</Link></>)}
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Browse />} />
          <Route path="/items/:id" element={<ItemPage />} />
          <Route path="/sell" element={<Guard><Create /></Guard>} />
          <Route path="/dashboard" element={<Guard><Dashboard /></Guard>} />
          <Route path="/profile" element={<Guard><Profile /></Guard>} />
          <Route path="/orders" element={<Guard><Orders /></Guard>} />
          <Route path="/orders/:id" element={<Guard><OrderPage /></Guard>} />
          <Route path="/admin" element={<Guard><Admin /></Guard>} />
          <Route path="/login" element={<Auth mode="login" />} />
          <Route path="/register" element={<Auth mode="register" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </>
  );
}
