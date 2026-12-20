import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, ChevronRight } from 'lucide-react';
import { HERO_STATS } from '../data/vistaData';
import VisionPreview from './VisionPreview';
import './HeroSection.css';

function AnimatedCounter({ target, suffix, staticValue }) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (target === null || target === undefined || target === 0) {
      setValue(0);
      return undefined;
    }

    let frameId;
    const duration = 900;
    const start = performance.now();

    const step = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      }
    };

    frameId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameId);
  }, [target]);

  if (staticValue) {
    return <>{staticValue}</>;
  }

  return (
    <>
      {target === 0 ? 'ZERO' : value}
      {target === 0 ? '' : suffix}
    </>
  );
}

/**
 * Two-column Hero section with bold headline, interactive CTAs, computer vision preview, and 4 capability stats.
 */
export default function HeroSection({ onOpenWatchDemo, onOpenConsole }) {
  const scrollToTech = () => {
    const el = document.getElementById('technology');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section id="home" className="hero">
      <div className="tech-grid-bg" />
      <div className="hero__glow-orb" />

      <div className="container">
        <div className="hero__grid">
          {/* Left Column */}
          <div>
            <div className="hero__badge">
              <span className="badge-dot" />
              <span>AI POWERED VISION SYSTEM • TOUCHLESS INTELLIGENCE</span>
            </div>

            <h1 className="hero__title">
              VISION-BASED{' '}
              <span className="text-gradient-blue">INTELLIGENCE</span> FOR SMART{' '}
              <span className="text-gradient-blue">TOUCHLESS INTERACTION</span>
            </h1>

            <p className="hero__description">
              Transforming human-computer interaction through intelligent computer vision.
              VISTA enables seamless touchless control using hand gestures while integrating
              safety-aware temporal behavior analysis for smarter and safer environments.
            </p>

            <div className="hero__actions">
              <button type="button" className="btn btn-primary" onClick={scrollToTech}>
                Explore Our Technology
                <ArrowRight size={17} />
              </button>

              <button type="button" className="btn btn-glass" onClick={onOpenWatchDemo}>
                <Play size={15} fill="currentColor" />
                Watch Demo
              </button>

              <button type="button" className="btn btn-outline" onClick={onOpenConsole}>
                Launch Platform
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {/* Right Column */}
          <div>
            <VisionPreview />
          </div>
        </div>

        {/* Performance Statistics / Core Capabilities Strip */}
        <div className="hero__stats-wrap">
          <div className="hero__stats-grid">
            {HERO_STATS.map((stat) => (
              <div key={stat.id} className="stat-block">
                <div className="stat-block__top">
                  <span className={`stat-block__value stat-block__value--${stat.accent}`}>
                    <AnimatedCounter
                      target={stat.countTarget}
                      suffix={stat.suffix}
                      staticValue={stat.staticValue}
                    />
                  </span>
                  <span className="stat-block__tag">{stat.displayTag}</span>
                </div>
                <div className="stat-block__label">{stat.label}</div>
                <div className="stat-block__detail">{stat.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
