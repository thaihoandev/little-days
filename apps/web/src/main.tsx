import React from 'react';
import { DeviceLock } from './DeviceLock.js';
import { createRoot } from 'react-dom/client';
import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/lora/latin-400.css';
import '@fontsource/lora/vietnamese-400.css';
import '@fontsource/lora/latin-400-italic.css';
import '@fontsource/lora/vietnamese-400-italic.css';
import '@fontsource/patrick-hand/latin-400.css';
import '@fontsource/patrick-hand/vietnamese-400.css';
import '../../../packages/scrapbook-renderer/additional-fonts.css';
import App from './App.js';
import './styles.css';
import './journal.css';
import './design.css';
import './polish.css';
import './creative.css';
import './timeline-album.css';
import './editor-upgrade.css';
import './journal-refresh.css';
import './timeline-journey.css';
import './memory-community.css';
import './interface-refinement.css';
import './reminders.css';
import './shared-plans.css';
import './design-refresh.css';
import './together.css';
import './presentation.css';
class Boundary extends React.Component<{ children: React.ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <main className="loading-screen">
        <h1>Cuốn sổ cần mở lại một chút</h1>
        <p>Nội dung đã lưu vẫn còn trên máy chủ. Tải lại trang để tiếp tục.</p>
        <button className="button primary" onClick={() => location.reload()}>
          Mở lại cuốn sổ
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <DeviceLock>
      <App />
    </DeviceLock>
  </Boundary>,
);

import './experience.css';
import './daily-polish.css';
import './main-pages.css';
import './interaction-polish.css';
import './photo-journal.css';
import './little-days-layout.css';
import './recap-studio.css';
import './portable-experience.css';
import './signature-features.css';
import './moment-composer.css';

if (
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

import './media-experience.css';

import './independent-spaces.css';
