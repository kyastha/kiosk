import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Printer, X } from 'lucide-react';

// Adapted from the upgraded UI's Navbar.jsx. Keep information local until real
// website destinations are configured; never interrupt an in-progress order.
const links = [
  { label: 'Product', title: 'School Print Kiosk', description: 'Upload your documents, choose your print settings, review the price, and follow your print order. Printing is A4, black and white.' },
  { label: 'About Us', title: 'About the school kiosk' },
  { label: 'Franchise', title: 'Franchise information', description: 'Franchise information has not been added to this website. Ask school staff for current information.' },
  { label: 'International', title: 'International information', description: 'International programme information has not been added to this website. Ask school staff for current information.' },
];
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
  return (
    <>
      <header className="qp-navbar">
        <a className="qp-brand" href="/" aria-label={`School Print Kiosk, ${schoolName}, home`}>
          <span className="brand-icon"><Printer size={22} strokeWidth={1.8} aria-hidden="true" /></span>
          <span className="qp-brand-copy">
            <span className="qp-brand-full">School Print Kiosk</span>
            <span className="qp-brand-short" aria-hidden="true">Print Kiosk</span>
            <span className="qp-school-name">{schoolName}</span>
          </span>
        </a>
        <nav className="qp-links" aria-label="Primary navigation">
          {links.map(link => (
            <button className="qp-nav-link" type="button" key={link.label} aria-haspopup="dialog"
              onClick={() => setPanel({ ...link, description: link.description || `School Print Kiosk is the document printing interface for ${schoolName}. Students and staff can prepare their files before collecting pages at the school kiosk.` })}>
              {link.label}
            </button>
          ))}
        </nav>
        <div className="qp-actions">
          {children}
          <button className="qp-contact" type="button" aria-haspopup="dialog" onClick={() => setPanel(contact)}>
            Get in touch <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        </div>
      </header>
      {panel && <InformationPanel panel={panel} onClose={() => setPanel(null)} />}
    </>
  );
}
