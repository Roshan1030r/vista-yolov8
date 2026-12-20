import React, { useState, useEffect } from 'react';
import { ShieldCheck, AlertTriangle, HelpCircle } from 'lucide-react';
import heroFeedImg from '../assets/vista-hero-feed.jpg';
import { VISION_PRESETS } from '../data/vistaData';
import './VisionPreview.css';

/**
 * Industrial AI Helmet Detection hero preview featuring real-style multi-person
 * Green (Helmet Detected), Red (No Helmet Detected), and Yellow (Uncertain) boxes.
 */
export default function VisionPreview() {
  const [presetIdx, setPresetIdx] = useState(0);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString('en-GB', { hour12: false })
  );

  const activePreset = VISION_PRESETS[presetIdx] || VISION_PRESETS[0];
  const isAlert = activePreset.badgeType === 'alert';
  const isUncertain = activePreset.badgeType === 'uncertain';

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(new Date().toLocaleTimeString('en-GB', { hour12: false }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div
      className={`vision-card ${isAlert ? 'vision-card--alert' : ''}`}
      aria-label="VISTA Multi-Person Helmet Detection Preview"
    >
      {/* Top camera telemetry header */}
      <div className="vision-card__topbar">
        <div className="vision-card__cam-id">
          <span className="vision-card__rec-dot" />
          <span>REC &nbsp;CAM-01 — SAFETY BAY</span>
        </div>
        <div className="vision-card__live-group">
          <span className="vision-card__preview-tag">AI PREVIEW</span>
          <span className="vision-card__live-pill">LIVE</span>
          <span className="vision-card__clock">{clockText}</span>
        </div>
      </div>

      {/* Main Camera Viewport showing realistic multi-person helmet detection image */}
      <div className="vision-card__viewport">
        <img
          src={heroFeedImg}
          alt="Multi-person industrial safety camera feed showing workers with Helmet Detected green bounding boxes, No Helmet Detected red bounding box, and Uncertain yellow bounding box"
          className="vision-card__img"
        />

        <div className="vision-card__scanline" />

        <div
          className={`vision-badge ${
            isAlert
              ? 'vision-badge--pose-alert'
              : isUncertain
                ? 'vision-badge--uncertain'
                : 'vision-badge--pose-normal'
          }`}
        >
          {isAlert ? (
            <AlertTriangle size={12} />
          ) : isUncertain ? (
            <HelpCircle size={12} />
          ) : (
            <ShieldCheck size={12} />
          )}
          <span>{activePreset.statusTag}</span>
        </div>
      </div>

      {/* Dark Translucent Telemetry Overlay Strip */}
      <div className="vision-card__hud">
        <div className="vision-hud__item">
          <span className="vision-hud__key">STATUS</span>
          <span className="vision-hud__val vision-hud__val--live">LIVE</span>
        </div>
        <div className="vision-hud__item">
          <span className="vision-hud__key">TRACKED</span>
          <span className="vision-hud__val">{activePreset.detected}</span>
        </div>
        <div className="vision-hud__item">
          <span className="vision-hud__key">SAFETY</span>
          <span
            className={`vision-hud__val ${
              isAlert
                ? 'vision-hud__val--alert'
                : isUncertain
                  ? 'vision-hud__val--uncertain'
                  : 'vision-hud__val--normal'
            }`}
          >
            {activePreset.behavior}
          </span>
        </div>
        <div className="vision-hud__item">
          <span className="vision-hud__key">CONFIDENCE</span>
          <span className="vision-hud__val">{activePreset.confidenceDemo}</span>
        </div>
        <div className="vision-hud__item">
          <span className="vision-hud__key">ENGINE</span>
          <span className="vision-hud__val">YOLOv8 (100e)</span>
        </div>
      </div>

      {/* Interactive Visual Preview State Switcher */}
      <div className="vision-card__controls">
        <span className="vision-card__preset-label">
          {activePreset.actionMapped}
        </span>
        <div className="vision-card__presets" role="group" aria-label="Helmet Detection States">
          {VISION_PRESETS.map((preset, idx) => {
            const active = idx === presetIdx;
            const alertClass =
              active && preset.badgeType === 'alert'
                ? 'vision-preset-btn--alert-active'
                : active && preset.badgeType === 'uncertain'
                  ? 'vision-preset-btn--uncertain-active'
                  : active
                    ? 'vision-preset-btn--active'
                    : '';
            return (
              <button
                key={preset.id}
                type="button"
                className={`vision-preset-btn ${alertClass}`}
                onClick={() => setPresetIdx(idx)}
              >
                {preset.tabLabel}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
