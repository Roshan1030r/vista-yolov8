import React from 'react';
import {
  Sparkles,
  UserCheck,
  Clock,
  Cpu,
  ArrowDown,
  Camera,
  Database,
} from 'lucide-react';
import './AboutSection.css';

/**
 * About VISTA project overview paired with a dual-branch computer vision system diagram.
 */
export default function AboutSection() {
  return (
    <section id="about" className="section section-alt">
      <div className="container">
        <div className="about__grid">
          <div className="reveal">
            <div className="section-badge">
              <span className="badge-dot" />
              <span>ABOUT THE PROJECT</span>
            </div>
            <h2 className="section-title about__title">
              MAKING <span className="text-gradient-blue">HUMAN-COMPUTER INTERACTION</span> SMARTER
            </h2>
            <p className="about__desc">
              VISTA (Vision-Based Interaction for Smart Touchless Action) is an intelligent computer
              vision system designed to bridge the gap between human gestures and digital
              interaction. By combining gesture recognition with safety-aware temporal behavior
              analysis, VISTA provides an intuitive, responsive, and intelligent interaction
              experience.
            </p>

            <div className="about__pillars">
              <div className="about__pillar">
                <div className="about__pillar-head">
                  <Sparkles size={16} className="about__pillar-icon" />
                  <span>Contact-Free UX</span>
                </div>
                <p className="about__pillar-text">
                  Replaces mouse and keyboard touchpoints with natural, configurable hand gestures.
                </p>
              </div>
              <div className="about__pillar">
                <div className="about__pillar-head">
                  <Clock size={16} className="about__pillar-icon" />
                  <span>Temporal Awareness</span>
                </div>
                <p className="about__pillar-text">
                  Evaluates motion continuity across frames instead of isolated single-frame snaps.
                </p>
              </div>
              <div className="about__pillar">
                <div className="about__pillar-head">
                  <UserCheck size={16} className="about__pillar-icon" />
                  <span>Human-Verified Safety</span>
                </div>
                <p className="about__pillar-text">
                  Suspicious behavior flags are surfaced to operators for human review and verification.
                </p>
              </div>
              <div className="about__pillar">
                <div className="about__pillar-head">
                  <Database size={16} className="about__pillar-icon" />
                  <span>Accessible Hardware</span>
                </div>
                <p className="about__pillar-text">
                  Designed to run using a standard webcam with modular Python, FastAPI, and SQLite.
                </p>
              </div>
            </div>
          </div>

          {/* Futuristic Visual Overview */}
          <div className="glass-card arch-panel reveal">
            <div className="arch-panel__header">
              <span className="arch-panel__title">VISTA DUAL-BRANCH ARCHITECTURE</span>
              <span className="arch-panel__chip">FINAL-YEAR PROJECT</span>
            </div>

            <div className="arch-flow">
              <div className="arch-node">
                <div className="arch-node__left">
                  <div className="arch-node__icon">
                    <Camera size={18} />
                  </div>
                  <div>
                    <div className="arch-node__name">Optical Capture Layer</div>
                    <div className="arch-node__sub">Standard Webcam + OpenCV Frame Stream</div>
                  </div>
                </div>
                <span className="arch-node__meta">INPUT</span>
              </div>

              <div className="arch-connector-down" aria-hidden="true">
                <ArrowDown size={16} />
              </div>

              <div className="arch-node">
                <div className="arch-node__left">
                  <div className="arch-node__icon">
                    <Cpu size={18} />
                  </div>
                  <div>
                    <div className="arch-node__name">Feature &amp; Landmark Engine</div>
                    <div className="arch-node__sub">MediaPipe Hand/Pose + YOLO Scene Context</div>
                  </div>
                </div>
                <span className="arch-node__meta">EXTRACTION</span>
              </div>

              <div className="arch-connector-down" aria-hidden="true">
                <ArrowDown size={16} />
              </div>

              <div className="arch-branches">
                <div className="arch-branch">
                  <div className="arch-branch__title">BRANCH A • TOUCHLESS ACTION</div>
                  <p className="arch-branch__text">
                    Maps hand landmarks to cursor control, selection, and configured system commands.
                  </p>
                </div>
                <div className="arch-branch arch-branch--safety">
                  <div className="arch-branch__title">BRANCH B • BEHAVIOR SAFETY</div>
                  <p className="arch-branch__text">
                    PyTorch temporal analysis labels patterns NORMAL or SUSPICIOUS for review.
                  </p>
                </div>
              </div>

              <div className="arch-connector-down" aria-hidden="true">
                <ArrowDown size={16} />
              </div>

              <div className="arch-node">
                <div className="arch-node__left">
                  <div className="arch-node__icon">
                    <UserCheck size={18} />
                  </div>
                  <div>
                    <div className="arch-node__name">FastAPI + React Console + SQLite</div>
                    <div className="arch-node__sub">Live HUD Telemetry &amp; Human-Verified Logs</div>
                  </div>
                </div>
                <span className="arch-node__meta">OUTPUT</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
