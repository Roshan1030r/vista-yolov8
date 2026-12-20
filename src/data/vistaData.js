export const NAV_LINKS = [
  { id: 'home', label: 'Home' },
  { id: 'solutions', label: 'Solutions' },
  { id: 'technology', label: 'Technology' },
  { id: 'about', label: 'About Us' },
  { id: 'contact', label: 'Contact' },
];

export const HERO_STATS = [
  {
    id: 'vision-processing',
    countTarget: null,
    staticValue: 'LIVE',
    displayTag: 'OpenCV Stream',
    accent: 'white',
    label: 'Real-Time Vision Processing',
    detail: 'Webcam frame stream & CV pipeline',
  },
  {
    id: 'gesture-recognition',
    countTarget: 21,
    suffix: ' Points',
    displayTag: 'Hand Mesh',
    accent: 'blue',
    label: 'Hand Gesture Recognition',
    detail: '3D landmark spatial tracking',
  },
  {
    id: 'temporal-analysis',
    countTarget: 2,
    suffix: ' States',
    displayTag: 'Normal / Suspicious',
    accent: 'cyan',
    label: 'Temporal Behavior Analysis',
    detail: 'Frame-sequence pattern modeling',
  },
  {
    id: 'touchless-interaction',
    countTarget: 0,
    suffix: '',
    displayTag: 'Touchless OS',
    accent: 'emerald',
    label: 'Touchless Computer Interaction',
    detail: 'Gesture-driven pointer & command control',
  },
];

export const VISION_PRESETS = [
  {
    id: 'multi-person',
    tabLabel: 'Multi-Person',
    detected: '4 PERSONS',
    behavior: '1 VIOLATION',
    badgeType: 'alert',
    actionMapped: 'Green: Helmet • Red: No Helmet • Yellow: Uncertain',
    confidenceDemo: '97% Peak',
    fpsDemo: 'Live Stream',
    statusTag: 'MULTI-TARGET • 4 TRACKS',
  },
  {
    id: 'helmet-verified',
    tabLabel: 'Helmet Safe',
    detected: '2 COMPLIANT',
    behavior: 'NORMAL',
    badgeType: 'normal',
    actionMapped: 'Yellow & White Hard Hats Verified',
    confidenceDemo: '92–97%',
    fpsDemo: 'Live Stream',
    statusTag: 'COMPLIANT • HARD HATS',
  },
  {
    id: 'uncertain-check',
    tabLabel: 'Low-Confidence',
    detected: '1 UNCERTAIN',
    behavior: 'REVIEW',
    badgeType: 'uncertain',
    actionMapped: 'Flagged for Re-Verification (No False Alert)',
    confidenceDemo: '58% Review',
    fpsDemo: 'Live Stream',
    statusTag: 'YELLOW • RETRYING',
  },
];

export const SOLUTIONS = [
  {
    id: 'ai-vision-systems',
    iconName: 'Camera',
    title: 'AI VISION SYSTEMS',
    description:
      'Advanced visual perception using webcam input, computer vision, and hand landmark detection.',
    features: [
      'Real-Time Hand Tracking',
      'Human Pose Estimation',
      'Visual Landmark Detection',
    ],
  },
  {
    id: 'touchless-automation',
    iconName: 'Cpu',
    title: 'TOUCHLESS AUTOMATION',
    description:
      'Interact with your computer naturally using intuitive hand gestures without physical contact.',
    features: [
      'Gesture-Based Cursor Control',
      'Touchless System Interaction',
      'Configurable Hand Gestures',
    ],
  },
  {
    id: 'safety-aware-monitoring',
    iconName: 'ShieldCheck',
    title: 'SAFETY-AWARE MONITORING',
    description:
      'Temporal behavior analysis identifies unusual movement patterns and classifies activity as NORMAL or SUSPICIOUS.',
    features: [
      'Temporal Pattern Analysis',
      'Suspicious Activity Detection',
      'Human-Verified Alerts',
    ],
  },
];

export const TECH_STACK = [
  {
    name: 'Python',
    role: 'Core Runtime',
    badge: 'PY',
    color: '#3B82F6',
    description:
      'Orchestrates the vision processing pipeline, model inference, gesture mapping, and backend event logic.',
  },
  {
    name: 'OpenCV',
    role: 'Frame Capture & Pre-Processing',
    badge: 'CV',
    color: '#00B4FF',
    description:
      'Handles live webcam stream acquisition, frame normalization, color-space conversion, and visual overlays.',
  },
  {
    name: 'MediaPipe',
    role: 'Hand & Pose Landmarks',
    badge: 'MP',
    color: '#06B6D4',
    description:
      'Extracts 21-point 3D hand landmarks and human body pose keypoints for responsive gesture classification.',
  },
  {
    name: 'YOLO',
    role: 'Visual Object Detection',
    badge: 'YL',
    color: '#38BDF8',
    description:
      'Performs spatial person and contextual object detection to anchor scene awareness across camera frames.',
  },
  {
    name: 'PyTorch',
    role: 'Temporal Deep Learning',
    badge: 'PT',
    color: '#60A5FA',
    description:
      'Powers sequence-based neural models that evaluate movement patterns over time to flag suspicious activity.',
  },
  {
    name: 'FastAPI',
    role: 'Inference & Telemetry API',
    badge: 'FA',
    color: '#10B981',
    description:
      'Exposes low-overhead REST and streaming endpoints connecting the Python CV engine with the web interface.',
  },
  {
    name: 'React.js',
    role: 'Interactive Console UI',
    badge: 'RC',
    color: '#00B4FF',
    description:
      'Drives the responsive control dashboard, live telemetry status overlays, and human-in-the-loop alert review.',
  },
  {
    name: 'SQLite',
    role: 'Structured Event Storage',
    badge: 'DB',
    color: '#818CF8',
    description:
      'Stores gesture configuration profiles, timestamped behavior logs, and human-verified alert records locally.',
  },
];

export const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'CAMERA INPUT',
    description: 'Capture live visual input through a standard webcam.',
    iconName: 'Video',
    tag: 'OpenCV Stream',
  },
  {
    step: '02',
    title: 'VISION PROCESSING',
    description: 'Extract hand landmarks and human pose information.',
    iconName: 'Scan',
    tag: 'MediaPipe + YOLO',
  },
  {
    step: '03',
    title: 'INTELLIGENT ANALYSIS',
    description: 'Recognize gestures and analyze temporal movement patterns.',
    iconName: 'BrainCircuit',
    tag: 'PyTorch Sequence',
  },
  {
    step: '04',
    title: 'ACTION & ALERT',
    description:
      'Execute configured touchless interactions and generate alerts for persistent suspicious patterns, subject to human verification.',
    iconName: 'ShieldAlert',
    tag: 'FastAPI + Human Review',
  },
];

export const CONSOLE_ACTIONS = [
  {
    id: 'palm',
    gesture: 'OPEN PALM',
    action: 'Media Play / Pause Toggle',
    behavior: 'NORMAL',
    confidence: 'Demo (0.94)',
    coords: { x: 52, y: 44 },
  },
  {
    id: 'point',
    gesture: 'INDEX POINT',
    action: 'Cursor Pointer Move (X: 640, Y: 380)',
    behavior: 'NORMAL',
    confidence: 'Demo (0.91)',
    coords: { x: 74, y: 28 },
  },
  {
    id: 'pinch',
    gesture: 'THUMB-INDEX PINCH',
    action: 'Primary Select / Click Dispatch',
    behavior: 'NORMAL',
    confidence: 'Demo (0.93)',
    coords: { x: 38, y: 58 },
  },
  {
    id: 'fist',
    gesture: 'CLOSED FIST',
    action: 'Lock Touchless Input Channel',
    behavior: 'NORMAL',
    confidence: 'Demo (0.95)',
    coords: { x: 24, y: 48 },
  },
  {
    id: 'suspicious',
    gesture: 'PERSISTENT RAPID MOTION',
    action: 'Safety Alert Flagged — Awaiting Operator Review',
    behavior: 'SUSPICIOUS',
    confidence: 'Demo (0.88)',
    coords: { x: 64, y: 66 },
  },
];
