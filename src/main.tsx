import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary';
import './index.css';
import './lib/cleanMediaShare';
import './lib/localFirstStorage';
import './lib/backupRestore';
import './lib/lightweightScaleHooks';
import {appUpdater} from './lib/appUpdater';

try {
  appUpdater.ensureServiceWorkerRegistered();
} catch {
  // Non-fatal in restricted preview iframes
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary label="PK CHAT">
      <App />
    </ErrorBoundary>
  );
}

