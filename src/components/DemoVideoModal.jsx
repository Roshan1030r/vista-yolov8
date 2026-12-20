import React, { useState, useEffect } from 'react';
import { X, Play, Pause, RotateCcw } from 'lucide-react';
import { WORKFLOW_STEPS } from '../data/vistaData';
import './Modals.css';

/**
 * Interactive 4-stage pipeline demonstration modal triggered by "Watch Demo".
 */
export default function DemoVideoModal({ isOpen, onClose, onOpenConsole }) {
  const [activeStep, setActiveStep] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !autoPlay) return undefined;
    const timer = setInterval(() => {
      setActiveStep((prev) => (prev + 1) % WORKFLOW_STEPS.length);
    }, 2800);
    return () => clearInterval(timer);
  }, [isOpen, autoPlay]);

  if (!isOpen) return null;

  const current = WORKFLOW_STEPS[activeStep];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-modal-title"
      onClick={onClose}
    >
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Play size={16} color="#00B4FF" fill="#00B4FF" />
            <h2 id="demo-modal-title" className="modal-title">
              VISTA Interactive Pipeline Walkthrough
            </h2>
            <span className="modal-tag">4-STAGE DEMO</span>
          </div>
          <button type="button" className="modal-close" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="walkthrough-steps">
            {WORKFLOW_STEPS.map((item, idx) => (
              <button
                key={item.step}
                type="button"
                className={`walkthrough-step ${
                  idx === activeStep ? 'walkthrough-step--active' : ''
                }`}
                onClick={() => {
                  setAutoPlay(false);
                  setActiveStep(idx);
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.7rem',
                    color: '#60a5fa',
                    marginBottom: 4,
                  }}
                >
                  STAGE {item.step}
                </div>
                <div
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    color: '#ffffff',
                  }}
                >
                  {item.title}
                </div>
              </button>
            ))}
          </div>

          <div className="walkthrough-stage">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="modal-tag">{current.tag}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="console-btn"
                  onClick={() => setAutoPlay((p) => !p)}
                >
                  {autoPlay ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Pause size={13} /> Pause Sequence
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Play size={13} /> Resume Sequence
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="console-btn"
                  onClick={() => {
                    setActiveStep(0);
                    setAutoPlay(true);
                  }}
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem', fontWeight: 800 }}>
              {current.step} – {current.title}
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.98rem', lineHeight: 1.65 }}>
              {current.description}
            </p>

            <div style={{ paddingTop: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  onOpenConsole();
                }}
              >
                Try Interactive Console Simulation
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
