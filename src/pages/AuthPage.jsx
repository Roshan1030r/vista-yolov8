import React, { useState } from 'react';
import {
  ArrowLeft,
  Mail,
  Lock,
  User,
  ShieldQuestion,
  KeyRound,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import VistaLogo from '../components/VistaLogo';
import {
  SECURITY_QUESTIONS,
  isValidGmail,
  loginUser,
  resendConfirmationEmail,
  signupUser,
} from '../services/authApi';
import './AuthPage.css';

/**
 * VISTA Authentication portal featuring tabbed Login and Sign Up backed by Supabase Auth & Postgres.
 */
export default function AuthPage({ initialTab = 'login', onAuthSuccess, onBackHome }) {
  const [activeTab, setActiveTab] = useState(initialTab === 'signup' ? 'signup' : 'login');

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Signup state
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [securityQuestion, setSecurityQuestion] = useState(SECURITY_QUESTIONS[0]);
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const switchTab = (nextTab) => {
    setActiveTab(nextTab);
    setErrorMsg('');
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!isValidGmail(loginEmail)) {
      setErrorMsg('Please enter a valid Gmail address (e.g., name@gmail.com).');
      return;
    }
    if (!loginPassword) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setSubmitting(true);
    setInfoMsg('');
    try {
      const user = await loginUser({
        email: loginEmail,
        password: loginPassword,
        rememberMe,
      });
      onAuthSuccess(user);
    } catch (err) {
      const msg = err.message || 'Unable to authenticate. Please try again.';
      setErrorMsg(msg);
      if (msg.toLowerCase().includes('confirm your gmail')) {
        setPendingConfirmEmail(loginEmail.trim().toLowerCase());
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (fullName.trim().length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!isValidGmail(signupEmail)) {
      setErrorMsg('Please enter a valid Gmail address (e.g., name@gmail.com).');
      return;
    }
    if (signupPassword.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (signupPassword !== confirmPassword) {
      setErrorMsg('Password and Confirm Password do not match.');
      return;
    }
    if (securityAnswer.trim().length < 2) {
      setErrorMsg('Please provide an answer to the selected security question.');
      return;
    }

    setSubmitting(true);
    setInfoMsg('');
    try {
      const result = await signupUser({
        fullName,
        email: signupEmail,
        password: signupPassword,
        confirmPassword,
        securityQuestion,
        securityAnswer,
      });
      if (result.confirmationRequired) {
        const cleaned = signupEmail.trim().toLowerCase();
        setLoginEmail(cleaned);
        setPendingConfirmEmail(cleaned);
        setInfoMsg(result.message);
        setActiveTab('login');
      } else {
        onAuthSuccess(result.user);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to create account. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    const emailTarget = pendingConfirmEmail || loginEmail;
    if (!isValidGmail(emailTarget)) return;
    setResending(true);
    setErrorMsg('');
    try {
      const res = await resendConfirmationEmail(emailTarget);
      setInfoMsg(res.message || `Verification email resent to ${emailTarget}.`);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to resend verification email right now.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="tech-grid-bg" />
      <div className="auth-page__orb-left" />
      <div className="auth-page__orb-right" />

      <div className="auth-shell">
        <div className="auth-topbar">
          <button type="button" className="auth-back-btn" onClick={onBackHome}>
            <ArrowLeft size={15} />
            Back to Home
          </button>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.7rem',
              color: '#60a5fa',
              letterSpacing: '0.08em',
            }}
          >
            SUPABASE SECURE ACCESS
          </span>
        </div>

        <div className="auth-card">
          <div className="auth-card__brand">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              aria-label="Return to VISTA Home"
            >
              <VistaLogo size={38} />
            </a>
            <p className="auth-card__subtitle">
              {activeTab === 'login'
                ? 'Sign in to access the VISTA platform workspace'
                : 'Create your VISTA platform account'}
            </p>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Authentication Mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'login'}
              className={`auth-tab ${activeTab === 'login' ? 'auth-tab--active' : ''}`}
              onClick={() => switchTab('login')}
            >
              LOGIN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'signup'}
              className={`auth-tab ${activeTab === 'signup' ? 'auth-tab--active' : ''}`}
              onClick={() => switchTab('signup')}
            >
              SIGN UP
            </button>
          </div>

          {infoMsg && (
            <div className="auth-info-box" role="status" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '9px' }}>
                <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>{infoMsg}</span>
              </div>
              {pendingConfirmEmail && (
                <div>
                  <button
                    type="button"
                    className="auth-switch-link"
                    onClick={handleResendVerification}
                    disabled={resending}
                    style={{ marginLeft: 26, fontSize: '0.8rem' }}
                  >
                    {resending ? 'Resending verification...' : 'Resend confirmation email'}
                  </button>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="auth-error-box" role="alert" style={{ marginBottom: '16px' }}>
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: '1px' }} />
              <div style={{ flex: 1 }}>
                <span>{errorMsg}</span>
                {pendingConfirmEmail && errorMsg.toLowerCase().includes('confirm') && (
                  <div style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="auth-switch-link"
                      onClick={handleResendVerification}
                      disabled={resending}
                      style={{ marginLeft: 0, fontSize: '0.8rem' }}
                    >
                      {resending ? 'Resending verification...' : 'Resend confirmation email'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'login' ? (
            <form className="auth-form" onSubmit={handleLoginSubmit} noValidate>
              <div className="auth-field">
                <label className="auth-label" htmlFor="login-email">
                  Gmail Address
                </label>
                <div className="auth-input-wrap">
                  <Mail size={16} className="auth-input-icon" />
                  <input
                    id="login-email"
                    type="email"
                    className="auth-input auth-input--with-icon"
                    placeholder="username@gmail.com"
                    autoComplete="email"
                    value={loginEmail}
                    onChange={(e) => {
                      setLoginEmail(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="login-password">
                  Password
                </label>
                <div className="auth-input-wrap">
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="login-password"
                    type={showLoginPw ? 'text' : 'password'}
                    className="auth-input auth-input--with-icon auth-input--with-toggle"
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => {
                      setLoginPassword(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowLoginPw((prev) => !prev)}
                  >
                    {showLoginPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="auth-options-row">
                <label className="auth-remember">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>Remember me</span>
                </label>
              </div>

              <button type="submit" className="btn btn-primary auth-submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Verifying...
                  </>
                ) : (
                  'Login'
                )}
              </button>

              <p className="auth-switch-text">
                Don&apos;t have an account?
                <button
                  type="button"
                  className="auth-switch-link"
                  onClick={() => switchTab('signup')}
                >
                  Sign Up.
                </button>
              </p>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleSignupSubmit} noValidate>
              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-name">
                  Full Name
                </label>
                <div className="auth-input-wrap">
                  <User size={16} className="auth-input-icon" />
                  <input
                    id="signup-name"
                    type="text"
                    className="auth-input auth-input--with-icon"
                    placeholder="Enter your full name"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-email">
                  Gmail Address
                </label>
                <div className="auth-input-wrap">
                  <Mail size={16} className="auth-input-icon" />
                  <input
                    id="signup-email"
                    type="email"
                    className="auth-input auth-input--with-icon"
                    placeholder="username@gmail.com"
                    autoComplete="email"
                    value={signupEmail}
                    onChange={(e) => {
                      setSignupEmail(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-password">
                  Password
                </label>
                <div className="auth-input-wrap">
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="signup-password"
                    type={showSignupPw ? 'text' : 'password'}
                    className="auth-input auth-input--with-icon auth-input--with-toggle"
                    placeholder="Minimum 8 characters"
                    autoComplete="new-password"
                    value={signupPassword}
                    onChange={(e) => {
                      setSignupPassword(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowSignupPw((prev) => !prev)}
                  >
                    {showSignupPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-confirm-password">
                  Confirm Password
                </label>
                <div className="auth-input-wrap">
                  <Lock size={16} className="auth-input-icon" />
                  <input
                    id="signup-confirm-password"
                    type={showConfirmPw ? 'text' : 'password'}
                    className="auth-input auth-input--with-icon auth-input--with-toggle"
                    placeholder="Re-enter your password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    onClick={() => setShowConfirmPw((prev) => !prev)}
                  >
                    {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-question">
                  Security Question
                </label>
                <div className="auth-input-wrap">
                  <ShieldQuestion size={16} className="auth-input-icon" />
                  <select
                    id="signup-question"
                    className="auth-select auth-input--with-icon"
                    value={securityQuestion}
                    onChange={(e) => setSecurityQuestion(e.target.value)}
                  >
                    {SECURITY_QUESTIONS.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="signup-answer">
                  Security Answer
                </label>
                <div className="auth-input-wrap">
                  <KeyRound size={16} className="auth-input-icon" />
                  <input
                    id="signup-answer"
                    type="text"
                    className="auth-input auth-input--with-icon"
                    placeholder="Enter your answer"
                    value={securityAnswer}
                    onChange={(e) => {
                      setSecurityAnswer(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                  />
                </div>
              </div>

              <button type="submit" className="btn btn-primary auth-submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Creating Account...
                  </>
                ) : (
                  'Create Account'
                )}
              </button>

              <p className="auth-switch-text">
                Already have an account?
                <button
                  type="button"
                  className="auth-switch-link"
                  onClick={() => switchTab('login')}
                >
                  Login.
                </button>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
