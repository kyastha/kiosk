import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Printer, X } from 'lucide-react';

// Adapted from the upgraded UI's Navbar.jsx. Keep information local until real
// website destinations are configured; never interrupt an in-progress order.
const contact = { title: 'Get in touch', description: 'For help with documents, print settings, or collecting your pages, speak to the school kiosk staff. Contact details have not been configured on this website.' };

function InformationPanel({ panel, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="qp-info-dialog" aria-labelledby="navbar-panel-title"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="qp-panel-heading">
        <div>
          <p className="eyebrow">School Print Kiosk</p>
          <h2 id="navbar-panel-title">{panel.title}</h2>
        </div>
        <button type="button" className="icon-button" aria-label="Close information" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <p className="qp-panel-description">{panel.description}</p>
      <button type="button" className="button secondary" onClick={onClose}>Back to the kiosk</button>
    </dialog>
  );
}

export function Navbar({ schoolName = 'School Print Kiosk', children }) {
  const [panel, setPanel] = useState(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const scrollPosition = () => Math.max(0, Math.min(
      window.scrollY,
      document.documentElement.scrollHeight - window.innerHeight,
    ));
    let previousScrollY = scrollPosition();

    const handleScroll = () => {
      const currentScrollY = scrollPosition();
      if (currentScrollY !== previousScrollY) {
        setHidden(currentScrollY > 24 && currentScrollY > previousScrollY);
        previousScrollY = currentScrollY;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <>
      <header className={`qp-header${hidden ? ' qp-header-hidden' : ''}`} onFocusCapture={() => setHidden(false)}>
        <div className="qp-navbar">
          <a className="qp-brand" href="/" aria-label={`School Print Kiosk, ${schoolName}, home`}>
            <span className="brand-icon"><Printer size={22} strokeWidth={1.8} aria-hidden="true" /></span>
            <span className="qp-brand-copy">
              <span className="qp-brand-full">School Print Kiosk</span>
              <span className="qp-brand-short" aria-hidden="true">Print Kiosk</span>
              <span className="qp-school-name">{schoolName}</span>
            </span>
          </a>
          <div className="qp-actions">
            {children}
            <button className="qp-contact" type="button" aria-haspopup="dialog" onClick={() => setPanel(contact)}>
              Get in touch <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      {panel && <InformationPanel panel={panel} onClose={() => setPanel(null)} />}
    </>
  );
}
