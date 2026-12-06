import Collector from '../pages/Collector';

export default function App() {
  if (window.location.pathname === '/collector') return <Collector />;
  return <main><h1>NeuroAlign</h1><p>Vision core setup is in progress.</p></main>;
}
