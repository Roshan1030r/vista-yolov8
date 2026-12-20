import React, { useState } from 'react';
import { Mail, GraduationCap, MonitorPlay, CheckCircle2, Send } from 'lucide-react';
import './ContactSection.css';

/**
 * Contact & Academic Demonstration inquiry section with interactive validation and confirmation state.
 */
export default function ContactSection({ onOpenConsole }) {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    topic: 'Academic Evaluation / Project Demo',
    message: '',
  });
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (error) setError('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.email.trim() || !formData.message.trim()) {
      setError('Please complete your name, email, and message before submitting.');
      return;
    }
    setSubmitted(true);
  };

  return (
    <section id="contact" className="section">
      <div className="container">
        <div className="section-header reveal">
          <div className="section-badge">
            <span className="badge-dot" />
            <span>CONNECT &amp; DEMONSTRATE</span>
          </div>
          <h2 className="section-title">
            REQUEST A <span className="text-gradient-blue">VISTA</span> DEMONSTRATION
          </h2>
          <p className="section-subtitle">
            Explore the architecture walkthrough, test the interactive console preview, or submit a
            demonstration inquiry.
          </p>
        </div>

        <div className="contact__grid">
          <div className="glass-card contact__info reveal">
            <div>
              <h3 className="contact__heading">PROJECT OVERVIEW &amp; ACCESS</h3>
              <p className="contact__text">
                Built as a final-year engineering capstone demonstrating touchless human-computer
                interaction paired with safety-aware temporal movement monitoring.
              </p>
            </div>

            <div className="contact__details">
              <div className="contact__detail-item">
                <GraduationCap size={20} className="contact__detail-icon" />
                <div>
                  <div className="contact__detail-label">Project Scope</div>
                  <div className="contact__detail-val">
                    Final-Year Engineering Project — Computer Vision &amp; HCI
                  </div>
                </div>
              </div>

              <div className="contact__detail-item">
                <MonitorPlay size={20} className="contact__detail-icon" />
                <div>
                  <div className="contact__detail-label">Interactive Sandbox</div>
                  <div className="contact__detail-val">
                    Simulate gestures and alert verification directly in browser
                  </div>
                </div>
              </div>

              <div className="contact__detail-item">
                <Mail size={20} className="contact__detail-icon" />
                <div>
                  <div className="contact__detail-label">Architecture Stack</div>
                  <div className="contact__detail-val">
                    Python • OpenCV • MediaPipe • YOLO • PyTorch • FastAPI • React.js
                  </div>
                </div>
              </div>
            </div>

            <div>
              <button type="button" className="btn btn-console" onClick={onOpenConsole}>
                Open Live Console Preview
              </button>
            </div>
          </div>

          <div className="glass-card contact__form-card reveal">
            {submitted ? (
              <div className="contact__success">
                <div className="contact__success-title">
                  <CheckCircle2 size={20} />
                  <span>Demonstration Request Logged</span>
                </div>
                <p className="contact__text">
                  Thank you, <strong>{formData.name}</strong>. Your inquiry regarding{' '}
                  <strong>{formData.topic}</strong> has been recorded for the VISTA presentation
                  session.
                </p>
                <div>
                  <button
                    type="button"
                    className="btn btn-glass"
                    onClick={() => {
                      setSubmitted(false);
                      setFormData({
                        name: '',
                        email: '',
                        topic: 'Academic Evaluation / Project Demo',
                        message: '',
                      });
                    }}
                  >
                    Send Another Inquiry
                  </button>
                </div>
              </div>
            ) : (
              <form className="contact__form" onSubmit={handleSubmit} noValidate>
                <div className="contact__row">
                  <div className="form-field">
                    <label className="form-label" htmlFor="contact-name">
                      Full Name
                    </label>
                    <input
                      id="contact-name"
                      name="name"
                      type="text"
                      className="form-input"
                      placeholder="Dr. Alex Morgan"
                      value={formData.name}
                      onChange={handleChange}
                    />
                  </div>
                  <div className="form-field">
                    <label className="form-label" htmlFor="contact-email">
                      Email Address
                    </label>
                    <input
                      id="contact-email"
                      name="email"
                      type="email"
                      className="form-input"
                      placeholder="evaluator@university.edu"
                      value={formData.email}
                      onChange={handleChange}
                    />
                  </div>
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="contact-topic">
                    Inquiry Focus
                  </label>
                  <select
                    id="contact-topic"
                    name="topic"
                    className="form-select"
                    value={formData.topic}
                    onChange={handleChange}
                  >
                    <option>Academic Evaluation / Project Demo</option>
                    <option>Touchless Gesture Pipeline Walkthrough</option>
                    <option>Temporal Behavior Monitoring Review</option>
                    <option>Technical Stack &amp; API Integration</option>
                  </select>
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="contact-message">
                    Message
                  </label>
                  <textarea
                    id="contact-message"
                    name="message"
                    className="form-textarea"
                    placeholder="Share questions or schedule a walkthrough of the VISTA platform..."
                    value={formData.message}
                    onChange={handleChange}
                  />
                </div>

                {error && <p className="contact__error">{error}</p>}

                <button type="submit" className="btn btn-primary">
                  <Send size={16} />
                  Submit Request
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
