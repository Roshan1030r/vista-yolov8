import React from 'react';

/**
 * Custom futuristic VISTA emblem combining an optical shield lens and neural focus reticle.
 */
export default function VistaLogo({ size = 34, showWordmark = true }) {
  return (
    <div className="vista-logo" style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vistaShieldGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#00B4FF" />
            <stop offset="100%" stopColor="#2878F0" />
          </linearGradient>
          <radialGradient id="vistaCoreGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#00B4FF" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#0B1426" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path
          d="M20 3L34 9.5V20.5C34 28.4 28.1 34.9 20 37.5C11.9 34.9 6 28.4 6 20.5V9.5L20 3Z"
          fill="url(#vistaCoreGlow)"
          stroke="url(#vistaShieldGrad)"
          strokeWidth="2"
        />
        <path
          d="M11 20C13.5 15.6 16.6 13.5 20 13.5C23.4 13.5 26.5 15.6 29 20C26.5 24.4 23.4 26.5 20 26.5C16.6 26.5 13.5 24.4 11 20Z"
          stroke="#60A5FA"
          strokeWidth="1.6"
        />
        <circle cx="20" cy="20" r="3.4" fill="#00B4FF" />
        <circle cx="20" cy="20" r="1.4" fill="#FFFFFF" />
      </svg>
      {showWordmark && (
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1 }}>
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 800,
              fontSize: '1.15rem',
              letterSpacing: '0.16em',
              color: '#FFFFFF',
            }}
          >
            VISTA
          </span>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.56rem',
              letterSpacing: '0.16em',
              color: '#60A5FA',
              marginTop: '2px',
            }}
          >
            VISION AI
          </span>
        </div>
      )}
    </div>
  );
}
