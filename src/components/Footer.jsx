import React from 'react';
import { NAV_LINKS } from '../data/vistaData';
import VistaLogo from './VistaLogo';
import './Footer.css';

/**
 * Enterprise footer with VISTA branding, short project summary, navigation links, and copyright.
 */
export default function Footer() {
  const handleScroll = (e, id) => {
    e.preventDefault();
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <footer className="footer">
      <div className="container">
        <div className="footer__top">
          <div className="footer__brand">
            <VistaLogo size={34} />
            <p className="footer__desc">
              VISTA (Vision-Based Interaction for Smart Touchless Action) unites hand gesture
              recognition and safety-aware temporal behavior analysis for intelligent, touch-free
              human-computer interaction.
            </p>
          </div>

          <div>
            <div className="footer__nav-title">Navigation</div>
            <ul className="footer__links">
              {NAV_LINKS.map((link) => (
                <li key={link.id}>
                  <a
                    href={`#${link.id}`}
                    className="footer__link"
                    onClick={(e) => handleScroll(e, link.id)}
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="footer__bottom">
          <span>
            &copy; {new Date().getFullYear()} VISTA — Vision-Based Interaction for Smart Touchless
            Action. All rights reserved.
          </span>
          <span>Final-Year Engineering Project • Computer Vision &amp; HCI</span>
        </div>
      </div>
    </footer>
  );
}
