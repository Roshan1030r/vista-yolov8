import React from 'react';
import { Camera, Cpu, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { SOLUTIONS } from '../data/vistaData';
import './SolutionsSection.css';

const ICON_MAP = {
  Camera,
  Cpu,
  ShieldCheck,
};

/**
 * Three-column enterprise capability showcase matching the clean glassmorphic card layout.
 */
export default function SolutionsSection() {
  return (
    <section id="solutions" className="section">
      <div className="container">
        <div className="section-header reveal">
          <div className="section-badge">
            <span className="badge-dot" />
            <span>CORE CAPABILITIES</span>
          </div>
          <h2 className="section-title">
            INTELLIGENT VISION FOR A <span className="text-gradient-blue">SMARTER WORLD</span>
          </h2>
          <p className="section-subtitle">
            VISTA combines computer vision, gesture recognition, and temporal behavior analysis
            to create a seamless and intelligent interaction experience.
          </p>
        </div>

        <div className="solutions__grid">
          {SOLUTIONS.map((item) => {
            const Icon = ICON_MAP[item.iconName] || Camera;
            return (
              <article key={item.id} className="glass-card solution-card reveal">
                <div className="solution-card__icon">
                  <Icon size={24} strokeWidth={1.85} />
                </div>
                <h3 className="solution-card__title">{item.title}</h3>
                <p className="solution-card__desc">{item.description}</p>
                <div className="solution-card__divider" />
                <ul className="solution-card__features">
                  {item.features.map((feat) => (
                    <li key={feat} className="solution-card__feature">
                      <CheckCircle2 size={16} className="solution-card__check" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
