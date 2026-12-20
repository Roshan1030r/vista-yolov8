import React from 'react';
import { Video, Scan, BrainCircuit, ShieldAlert } from 'lucide-react';
import { WORKFLOW_STEPS } from '../data/vistaData';
import './WorkflowSection.css';

const STEP_ICONS = {
  Video,
  Scan,
  BrainCircuit,
  ShieldAlert,
};

/**
 * 4-step connected pipeline visualization showing how VISTA processes vision input into action & alerts.
 */
export default function WorkflowSection() {
  return (
    <section id="workflow" className="section">
      <div className="container">
        <div className="section-header reveal">
          <div className="section-badge">
            <span className="badge-dot" />
            <span>SYSTEM PIPELINE</span>
          </div>
          <h2 className="section-title">
            HOW <span className="text-gradient-blue">VISTA</span> WORKS
          </h2>
          <p className="section-subtitle">
            From raw webcam capture to gesture-driven actions and human-verified behavior alerts in
            four structured processing stages.
          </p>
        </div>

        <div className="workflow__track">
          <div className="workflow__connector" aria-hidden="true" />
          {WORKFLOW_STEPS.map((item) => {
            const Icon = STEP_ICONS[item.iconName] || Video;
            return (
              <article key={item.step} className="glass-card workflow__card reveal">
                <div className="workflow__top">
                  <div className="workflow__icon-box">
                    <Icon size={22} />
                  </div>
                  <span className="workflow__num">{item.step}</span>
                </div>
                <span className="workflow__tag">{item.tag}</span>
                <h3 className="workflow__title">
                  {item.step} – {item.title}
                </h3>
                <p className="workflow__desc">{item.description}</p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
