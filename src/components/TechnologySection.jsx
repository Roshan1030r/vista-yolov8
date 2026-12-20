import React from 'react';
import { Layers } from 'lucide-react';
import { TECH_STACK } from '../data/vistaData';
import './TechnologySection.css';

/**
 * Technology stack showcase explaining how VISTA's CV, ML, backend, and frontend tools integrate.
 */
export default function TechnologySection() {
  return (
    <section id="technology" className="section section-alt">
      <div className="container">
        <div className="section-header reveal">
          <div className="section-badge">
            <span className="badge-dot" />
            <span>MODULAR AI STACK</span>
          </div>
          <h2 className="section-title">
            POWERED BY <span className="text-gradient-blue">NEXT-GENERATION</span> COMPUTER VISION
          </h2>
          <p className="section-subtitle">
            An integrated Python inference pipeline paired with a fast API layer and a responsive
            React interface.
          </p>
        </div>

        <div className="tech-integration-box reveal">
          <div>
            <div className="tech-integration-box__label">
              <Layers size={14} />
              <span>END-TO-END ARCHITECTURE FLOW</span>
            </div>
            <p className="tech-integration-box__text">
              <strong>OpenCV</strong> acquires live webcam frames inside a <strong>Python</strong>{' '}
              runtime, feeding <strong>MediaPipe</strong> for hand &amp; pose landmarks and{' '}
              <strong>YOLO</strong> for scene detection. <strong>PyTorch</strong> analyzes
              temporal movement patterns, <strong>FastAPI</strong> streams results to the{' '}
              <strong>React.js</strong> console, and <strong>SQLite</strong> logs events and
              human-verified alerts.
            </p>
          </div>
        </div>

        <div className="tech-grid">
          {TECH_STACK.map((tech) => (
            <article key={tech.name} className="glass-card tech-card reveal">
              <div className="tech-card__head">
                <div
                  className="tech-card__badge"
                  style={{
                    borderColor: `${tech.color}55`,
                    color: tech.color,
                  }}
                >
                  {tech.badge}
                </div>
                <span className="tech-card__role">{tech.role}</span>
              </div>
              <h3 className="tech-card__name">{tech.name}</h3>
              <p className="tech-card__desc">{tech.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
