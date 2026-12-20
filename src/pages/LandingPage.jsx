import React, { useState, useEffect } from 'react';
import Navbar from '../components/Navbar';
import HeroSection from '../components/HeroSection';
import SolutionsSection from '../components/SolutionsSection';
import TechnologySection from '../components/TechnologySection';
import WorkflowSection from '../components/WorkflowSection';
import AboutSection from '../components/AboutSection';
import ContactSection from '../components/ContactSection';
import Footer from '../components/Footer';
import DemoVideoModal from '../components/DemoVideoModal';
import RequestDemoModal from '../components/RequestDemoModal';

const SECTION_IDS = ['home', 'solutions', 'technology', 'about', 'contact'];

/**
 * Existing VISTA landing page preserved intact, routing Launch Platform and Live Console
 * into the authentication flow.
 */
export default function LandingPage({ onLaunchPlatform }) {
  const [activeSection, setActiveSection] = useState('home');
  const [demoVideoOpen, setDemoVideoOpen] = useState(false);
  const [requestDemoOpen, setRequestDemoOpen] = useState(false);

  useEffect(() => {
    const revealEls = document.querySelectorAll('.reveal');
    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
          }
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -20px 0px' }
    );
    revealEls.forEach((el) => revealObserver.observe(el));

    const handleScrollSpy = () => {
      const scrollPos = window.scrollY + 140;
      let current = 'home';
      for (const id of SECTION_IDS) {
        const section = document.getElementById(id);
        if (section && section.offsetTop <= scrollPos) {
          current = id;
        }
      }
      setActiveSection(current);
    };

    window.addEventListener('scroll', handleScrollSpy, { passive: true });
    handleScrollSpy();

    return () => {
      revealObserver.disconnect();
      window.removeEventListener('scroll', handleScrollSpy);
    };
  }, []);

  return (
    <div className="vista-app">
      <Navbar
        activeSection={activeSection}
        onOpenConsole={onLaunchPlatform}
        onOpenDemoRequest={() => setRequestDemoOpen(true)}
      />

      <main>
        <HeroSection
          onOpenWatchDemo={() => setDemoVideoOpen(true)}
          onOpenConsole={onLaunchPlatform}
        />
        <SolutionsSection />
        <TechnologySection />
        <WorkflowSection />
        <AboutSection />
        <ContactSection onOpenConsole={onLaunchPlatform} />
      </main>

      <Footer />

      <DemoVideoModal
        isOpen={demoVideoOpen}
        onClose={() => setDemoVideoOpen(false)}
        onOpenConsole={onLaunchPlatform}
      />
      <RequestDemoModal isOpen={requestDemoOpen} onClose={() => setRequestDemoOpen(false)} />
    </div>
  );
}
