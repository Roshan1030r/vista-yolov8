import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, Send } from 'lucide-react';
import './Modals.css';

/**
 * Modal triggered from the navbar "Request a Demo" button.
 */
export default function RequestDemoModal({ isOpen, onClose }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) {
      setError('Please enter your name and email address.');
      return;
    }
    setDone(true);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="request-demo-title"
      onClick={onClose}
    >
      <div className="modal-box modal-box--narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <h2 id="request-demo-title" className="modal-title">
              Request a VISTA Demo
            </h2>
            <span className="modal-tag">PROJECT PRESENTATION</span>
          </div>
          <button type="button" className="modal-close" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {done ? (
            <div className="contact__success">
              <div className="contact__success-title">
                <CheckCircle2 size={20} />
                <span>Demo Request Confirmed</span>
              </div>
              <p className="contact__text">
                Thank you, <strong>{name}</strong>. Your demo session request has been noted for{' '}
                <strong>{email}</strong>.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setDone(false);
                  setName('');
                  setEmail('');
                  setNotes('');
                  onClose();
                }}
              >
                Done
              </button>
            </div>
          ) : (
            <form className="contact__form" onSubmit={handleSubmit} noValidate>
              <div className="form-field">
                <label className="form-label" htmlFor="modal-name">
                  Full Name
                </label>
                <input
                  id="modal-name"
                  className="form-input"
                  type="text"
                  placeholder="Prof. Jordan Lee"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError('');
                  }}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="modal-email">
                  Email Address
                </label>
                <input
                  id="modal-email"
                  className="form-input"
                  type="email"
                  placeholder="name@institution.edu"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                  }}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="modal-notes">
                  Focus Area (Optional)
                </label>
                <textarea
                  id="modal-notes"
                  className="form-textarea"
                  placeholder="Touchless gesture control, temporal monitoring, or architecture review..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              {error && <p className="contact__error">{error}</p>}

              <button type="submit" className="btn btn-primary">
                <Send size={15} />
                Confirm Request
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
