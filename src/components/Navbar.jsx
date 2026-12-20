import React, { useState, useEffect } from 'react';
import { Activity, Menu, X } from 'lucide-react';
import { NAV_LINKS } from '../data/vistaData';
import VistaLogo from './VistaLogo';
import './Navbar.css';

/**
 * Fixed top navigation bar with scroll-spy active section highlighting and action buttons.
 */
export default function Navbar({ activeSection, onOpenConsole, onOpenDemoRequest }) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleLinkClick = (e, id) => {
    e.preventDefault();
    setMobileOpen(false);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <header className={`navbar ${scrolled ? 'navbar--scrolled' : ''}`}>
      <div className="container navbar__inner">
        <a
          href="#home"
          className="navbar__brand"
          aria-label="VISTA Home"
          onClick={(e) => handleLinkClick(e, 'home')}
        >
          <VistaLogo size={34} />
        </a>

        <nav aria-label="Primary Navigation">
          <ul className="navbar__links">
            {NAV_LINKS.map((link) => (
              <li key={link.id}>
                <a
                  href={`#${link.id}`}
                  className={`navbar__link ${activeSection === link.id ? 'navbar__link--active' : ''}`}
                  onClick={(e) => handleLinkClick(e, link.id)}
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="navbar__actions">
          <button
            type="button"
            className="btn btn-console navbar__action-btn"
            onClick={onOpenConsole}
          >
            <Activity size={15} />
            Live Console
          </button>
          <button
            type="button"
            className="btn btn-primary navbar__action-btn"
            onClick={onOpenDemoRequest}
          >
            Request a Demo
          </button>
        </div>

        <button
          type="button"
          className="navbar__toggle"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          {mobileOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {mobileOpen && (
        <div className="navbar__mobile">
          <ul className="navbar__mobile-links">
            {NAV_LINKS.map((link) => (
              <li key={link.id}>
                <a
                  href={`#${link.id}`}
                  className={`navbar__mobile-link ${
                    activeSection === link.id ? 'navbar__mobile-link--active' : ''
                  }`}
                  onClick={(e) => handleLinkClick(e, link.id)}
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="navbar__mobile-actions">
            <button
              type="button"
              className="btn btn-console navbar__action-btn"
              onClick={() => {
                setMobileOpen(false);
                onOpenConsole();
              }}
            >
              <Activity size={15} />
              Live Console
            </button>
            <button
              type="button"
              className="btn btn-primary navbar__action-btn"
              onClick={() => {
                setMobileOpen(false);
                onOpenDemoRequest();
              }}
            >
              Request a Demo
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
