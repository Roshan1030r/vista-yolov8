import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Video,
  VideoOff,
  Play,
  Square,
  RefreshCw,
  Maximize2,
  Minimize2,
  AlertCircle,
  Cpu,
  ShieldCheck,
  ShieldAlert,
  HelpCircle,
  Upload,
  Eye,
  Circle,
  Download,
  Trash2,
  Film,
  Camera,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  connectCamera,
  disconnectCamera,
  startCameraDetection,
  stopCameraDetection,
  getCameraTelemetry,
  getCameraStreamUrl,
  detectFrame,
  uploadModelWeights,
  getViolationImageUrl,
  listRecordings,
  uploadRecording,
  getRecordingVideoUrl,
  deleteRecording,
  listPhotos,
  capturePhoto,
  getPhotoImageUrl,
  deletePhoto,
  downloadStorageAsset,
  getDetectWsUrl,
  formatDateTime,
} from '../../services/dashboardApi';
import { getSupabaseAccessToken } from '../../services/authApi';

const RECORD_DURATION_SECONDS = 60;

function formatDurationClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Live Camera & Real-Time Helmet Detection workspace with 1-minute recorded footage capture,
 * crisp bounding boxes over live camera feeds, and persisted playback archive.
 */
export default function LiveDetectionView({
  cameras,
  modelStatus,
  onModelUpdated,
  onCamerasChanged,
  onDetectionEvents,
  onNavigateSettings,
  onInspectViolation,
}) {
  const [selectedCamId, setSelectedCamId] = useState(
    () => (cameras[0] ? cameras[0].id : 'cam_browser_default')
  );
  const [browserDevices, setBrowserDevices] = useState([]);
  const [activeDeviceIdx, setActiveDeviceIdx] = useState(0);

  const [camStatus, setCamStatus] = useState('disconnected'); // disconnected | connecting | connected | error
  const [camError, setCamError] = useState('');
  const [detecting, setDetecting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSecondsLeft, setRecordSecondsLeft] = useState(RECORD_DURATION_SECONDS);
  const [recordingMsg, setRecordingMsg] = useState('');
  const [uploadingRec, setUploadingRec] = useState(false);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [photoMsg, setPhotoMsg] = useState('');
  const [inspectedPhoto, setInspectedPhoto] = useState(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamNonce, setStreamNonce] = useState(Date.now());
  const [uploadingModel, setUploadingModel] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');

  const [telemetry, setTelemetry] = useState({
    persons: 0,
    helmets: 0,
    no_helmets: 0,
    uncertain: 0,
    inference_ms: 0,
    detections: [],
  });
  const [sessionViolations, setSessionViolations] = useState([]);
  const [recordings, setRecordings] = useState([]);
  const [photos, setPhotos] = useState([]);

  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const mjpegImgRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const captureCanvasRef = useRef(null);
  const snapshotCanvasRef = useRef(null);
  const recordCanvasRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordLoopRafRef = useRef(null);
  const recordTimerRef = useRef(null);
  const recordStartTimeRef = useRef(0);
  const recordStatsRef = useRef({ maxPersons: 0, helmets: 0, violations: 0 });
  const autoStopAfterRecordRef = useRef(false);

  const wsRef = useRef(null);
  const detectingRef = useRef(false);
  const recordingRef = useRef(false);
  const inFlightRef = useRef(false);
  const frameLoopRef = useRef(null);
  const latestDetectionsRef = useRef([]);
  const selectedCamRef = useRef(null);

  const selectedCamera =
    cameras.find((c) => c.id === selectedCamId) || cameras[0] || {
      id: 'cam_browser_default',
      name: 'Primary Webcam',
      source_type: 'browser_webcam',
      source_uri: 'default',
      zone: 'Local Workstation',
    };

  selectedCamRef.current = selectedCamera;
  const isBrowserCam = selectedCamera.source_type === 'browser_webcam';

  const fetchRecordings = useCallback(async () => {
    try {
      const res = await listRecordings();
      setRecordings(res.recordings || []);
    } catch {
      // ignore transient error
    }
  }, []);

  const fetchPhotos = useCallback(async () => {
    try {
      const res = await listPhotos();
      setPhotos(res.photos || []);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshBrowserDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      setBrowserDevices(videoInputs);
      return videoInputs;
    } catch {
      return [];
    }
  }, []);

  const clearOverlayCanvas = useCallback(() => {
    latestDetectionsRef.current = [];
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const drawBoxesOntoContext = useCallback((ctx, vw, vh, detections) => {
    detections.forEach((det) => {
      const x1 = det.x1 * vw;
      const y1 = det.y1 * vh;
      const boxW = Math.max(8, (det.x2 - det.x1) * vw);
      const boxH = Math.max(8, (det.y2 - det.y1) * vh);

      const isScanning = det.label === 'Scanning...';
      const isUncertain = !isScanning && (Boolean(det.is_uncertain) || det.status === 'uncertain');
      const isVio = !isScanning && !isUncertain && Boolean(det.is_violation);
      const borderColor = isScanning
        ? '#38BDF8'
        : isUncertain
          ? '#F59E0B'
          : isVio
            ? '#EF4444'
            : '#10B981';
      const fillTint = isScanning
        ? 'rgba(56, 189, 248, 0.12)'
        : isUncertain
          ? 'rgba(245, 158, 11, 0.14)'
          : isVio
            ? 'rgba(239, 68, 68, 0.12)'
            : 'rgba(16, 185, 129, 0.10)';
      const pillBg = isScanning
        ? 'rgba(2, 132, 199, 0.94)'
        : isUncertain
          ? 'rgba(245, 158, 11, 0.96)'
          : isVio
            ? 'rgba(220, 38, 38, 0.94)'
            : 'rgba(5, 150, 105, 0.94)';
      const pillText = isUncertain ? '#111827' : '#FFFFFF';

      // Subtle fill inside bounding box
      ctx.fillStyle = fillTint;
      ctx.fillRect(x1, y1, boxW, boxH);

      // Bold primary bounding box matching reference style
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(3, Math.round(vw / 210));
      ctx.strokeRect(x1, y1, boxW, boxH);

      // Crisp inner white corner accents
      const cornerLen = Math.min(18, boxW * 0.22, boxH * 0.22);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, Math.round(vw / 320));
      ctx.beginPath();
      ctx.moveTo(x1, y1 + cornerLen);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1 + cornerLen, y1);
      ctx.moveTo(x1 + boxW - cornerLen, y1);
      ctx.lineTo(x1 + boxW, y1);
      ctx.lineTo(x1 + boxW, y1 + cornerLen);
      ctx.moveTo(x1, y1 + boxH - cornerLen);
      ctx.lineTo(x1, y1 + boxH);
      ctx.lineTo(x1 + cornerLen, y1 + boxH);
      ctx.moveTo(x1 + boxW - cornerLen, y1 + boxH);
      ctx.lineTo(x1 + boxW, y1 + boxH);
      ctx.lineTo(x1 + boxW, y1 + boxH - cornerLen);
      ctx.stroke();

      // Label above box
      const confPct = Number(det.confidence_pct || 0);
      const labelText = confPct > 0 ? `${det.label} • ${confPct.toFixed(1)}%` : det.label;
      const fontSize = Math.max(14, Math.round(vw / 42));
      ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
      const textWidth = ctx.measureText(labelText).width;
      const pillH = Math.max(26, Math.round(vw / 24));
      const labelY = Math.max(2, y1 - pillH - 2);

      ctx.fillStyle = pillBg;
      ctx.fillRect(x1, labelY, textWidth + 16, pillH);

      ctx.fillStyle = pillText;
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, x1 + 8, labelY + pillH / 2);
    });
  }, []);

  const drawDetectionsOnCanvas = useCallback(
    (detections) => {
      latestDetectionsRef.current = detections;
      const video = videoRef.current;
      const canvas = overlayCanvasRef.current;
      if (!video || !canvas) return;

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, vw, vh);
      drawBoxesOntoContext(ctx, vw, vh, detections);
    },
    [drawBoxesOntoContext]
  );

  const stopRecording = useCallback(async () => {
    recordingRef.current = false;
    setRecording(false);
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordLoopRafRef.current) {
      cancelAnimationFrame(recordLoopRafRef.current);
      recordLoopRafRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  }, []);

  const stopDetection = useCallback(async () => {
    detectingRef.current = false;
    setDetecting(false);
    if (frameLoopRef.current) {
      clearTimeout(frameLoopRef.current);
      frameLoopRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    inFlightRef.current = false;
    clearOverlayCanvas();
    if (recordingRef.current) {
      await stopRecording();
    }
    if (selectedCamRef.current && selectedCamRef.current.source_type !== 'browser_webcam') {
      try {
        await stopCameraDetection(selectedCamRef.current.id);
      } catch {
        // ignore cleanup error
      }
    }
  }, [clearOverlayCanvas, stopRecording]);

  const disconnectCurrentCamera = useCallback(async () => {
    await stopDetection();
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (selectedCamRef.current) {
      try {
        await disconnectCamera(selectedCamRef.current.id);
      } catch {
        // ignore
      }
    }
    setCamStatus('disconnected');
    setTelemetry({ persons: 0, helmets: 0, no_helmets: 0, inference_ms: 0, detections: [] });
    onCamerasChanged();
  }, [stopDetection, onCamerasChanged]);

  useEffect(() => {
    refreshBrowserDevices();
    fetchRecordings();
    fetchPhotos();
    return () => {
      detectingRef.current = false;
      recordingRef.current = false;
      if (frameLoopRef.current) clearTimeout(frameLoopRef.current);
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (recordLoopRafRef.current) cancelAnimationFrame(recordLoopRafRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (wsRef.current) wsRef.current.close();
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [refreshBrowserDevices, fetchRecordings, fetchPhotos]);

  useEffect(() => {
    if (cameras.length > 0 && !cameras.some((c) => c.id === selectedCamId)) {
      setSelectedCamId(cameras[0].id);
    }
  }, [cameras, selectedCamId]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Poll telemetry for backend OpenCV/IP cameras when connected & detecting
  useEffect(() => {
    if (isBrowserCam || camStatus !== 'connected' || !detecting) return undefined;
    const timer = setInterval(async () => {
      try {
        const data = await getCameraTelemetry(selectedCamera.id);
        setTelemetry((prev) => ({
          ...prev,
          persons: data.persons || 0,
          helmets: data.helmets || 0,
          no_helmets: data.no_helmets || 0,
          inference_ms: data.inference_ms || 0,
        }));
        onDetectionEvents([], []);
      } catch {
        // ignore transient poll error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [isBrowserCam, camStatus, detecting, selectedCamera.id, onDetectionEvents]);

  const connectBrowserWebcam = async (deviceIndexOverride = null) => {
    setCamError('');
    setCamStatus('connecting');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamStatus('error');
      setCamError('Camera API is unavailable in this browser context (requires localhost or HTTPS).');
      return false;
    }

    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      const devices = await refreshBrowserDevices();
      const idxToUse = deviceIndexOverride !== null ? deviceIndexOverride : activeDeviceIdx;
      const chosen = devices[idxToUse];

      const constraints = {
        audio: false,
        video: chosen?.deviceId
          ? { deviceId: { exact: chosen.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }

      setCamStatus('connected');
      refreshBrowserDevices().catch(() => {});
      connectCamera(selectedCamera.id)
        .then(() => onCamerasChanged())
        .catch(() => {});
      return true;
    } catch (err) {
      setCamStatus('error');
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCamError(
          'Camera permission was denied. Please grant webcam access in your browser permissions and click Connect Camera again.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCamError(
          'No webcam or USB camera detected. Connect a camera device and click Connect Camera.'
        );
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCamError(
          'Camera is currently in use by another application. Close other camera apps and retry.'
        );
      } else {
        setCamError(err?.message || 'Unable to connect to camera.');
      }
      return false;
    }
  };

  const handleConnect = async () => {
    setCamError('');
    if (isBrowserCam) {
      return connectBrowserWebcam();
    }

    setCamStatus('connecting');
    try {
      await connectCamera(selectedCamera.id);
      setStreamNonce(Date.now());
      setCamStatus('connected');
      onCamerasChanged();
      return true;
    } catch (err) {
      setCamStatus('error');
      setCamError(err.message || 'Unable to open OpenCV / IP camera stream.');
      onCamerasChanged();
      return false;
    }
  };

  const handleInferenceResponse = useCallback(
    (res) => {
      if (!res || !res.ready) {
        if (res?.model_status) {
          onModelUpdated(res.model_status);
          setCamError(res.model_status.error_detail || 'AI model weights are not ready.');
        }
        stopDetection();
        return;
      }

      const dets = res.detections || [];
      drawDetectionsOnCanvas(dets);

      const persons = res.persons || 0;
      const helmets = res.helmets || 0;
      const noHelmets = res.no_helmets || 0;
      const uncertain = res.uncertain || 0;

      if (recordingRef.current) {
        recordStatsRef.current.maxPersons = Math.max(recordStatsRef.current.maxPersons, persons);
        recordStatsRef.current.helmets = Math.max(recordStatsRef.current.helmets, helmets);
        if (res.new_violations?.length) {
          recordStatsRef.current.violations += res.new_violations.length;
        }
      }

      setTelemetry({
        persons,
        helmets,
        no_helmets: noHelmets,
        uncertain,
        inference_ms: res.inference_ms || 0,
        detections: dets,
      });

      if (
        (res.new_violations && res.new_violations.length > 0) ||
        (res.new_notifications && res.new_notifications.length > 0)
      ) {
        if (res.new_violations?.length) {
          setSessionViolations((prev) => [...res.new_violations, ...prev].slice(0, 8));
        }
        onDetectionEvents(res.new_violations || [], res.new_notifications || []);
      }
    },
    [drawDetectionsOnCanvas, onDetectionEvents, onModelUpdated, stopDetection]
  );

  const scheduleNextFrame = useCallback(() => {
    if (!detectingRef.current) return;
    if (frameLoopRef.current) clearTimeout(frameLoopRef.current);

    frameLoopRef.current = setTimeout(async () => {
      if (!detectingRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || inFlightRef.current) {
        scheduleNextFrame();
        return;
      }

      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }
      const capCanvas = captureCanvasRef.current;
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const scale = vw > 640 ? 640 / vw : 1;
      capCanvas.width = Math.round(vw * scale);
      capCanvas.height = Math.round(vh * scale);
      const ctx = capCanvas.getContext('2d');
      ctx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);

      inFlightRef.current = true;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        const dataUrl = capCanvas.toDataURL('image/jpeg', 0.78);
        ws.send(
          JSON.stringify({
            camera_id: selectedCamera.id,
            camera_name: selectedCamera.name,
            zone: selectedCamera.zone || 'Workspace',
            image_base64: dataUrl,
          })
        );
      } else {
        try {
          const res = await detectFrame({
            camera_id: selectedCamera.id,
            camera_name: selectedCamera.name,
            zone: selectedCamera.zone || 'Workspace',
            source_canvas: capCanvas,
          });
          handleInferenceResponse(res);
        } catch (err) {
          setCamError(err.message || 'Inference request failed.');
        } finally {
          inFlightRef.current = false;
          scheduleNextFrame();
        }
      }
    }, 100);
  }, [handleInferenceResponse, selectedCamera.id, selectedCamera.name, selectedCamera.zone]);

  const handleStartDetection = async () => {
    setCamError('');
    if (!modelStatus?.ready) {
      setCamError(
        modelStatus?.error_detail ||
          'Trained YOLO helmet detection model weights are unavailable. Configure model weights in Settings first.'
      );
      return false;
    }

    if (camStatus !== 'connected') {
      const ok = await handleConnect();
      if (!ok) return false;
    }

    if (!isBrowserCam) {
      try {
        await startCameraDetection(selectedCamera.id);
        detectingRef.current = true;
        setDetecting(true);
        return true;
      } catch (err) {
        setCamError(err.message || 'Failed to start backend detection.');
        return false;
      }
    }

    detectingRef.current = true;
    setDetecting(true);

    const token = await getSupabaseAccessToken().catch(() => '');
    const wsUrl = getDetectWsUrl(token || '');
    if (!wsUrl) {
      scheduleNextFrame();
      return true;
    }
    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        scheduleNextFrame();
      };

      ws.onmessage = (event) => {
        inFlightRef.current = false;
        try {
          const parsed = JSON.parse(event.data);
          handleInferenceResponse(parsed);
        } catch {
          // ignore malformed msg
        }
        if (detectingRef.current) {
          scheduleNextFrame();
        }
      };

      ws.onerror = () => {
        wsRef.current = null;
        inFlightRef.current = false;
        if (detectingRef.current) {
          scheduleNextFrame();
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        inFlightRef.current = false;
        if (detectingRef.current) {
          scheduleNextFrame();
        }
      };
    } catch {
      scheduleNextFrame();
    }
    return true;
  };

  const startTimedRecording = async () => {
    setRecordingMsg('');
    setCamError('');

    if (!detectingRef.current) {
      autoStopAfterRecordRef.current = true;
      const started = await handleStartDetection();
      if (!started) {
        autoStopAfterRecordRef.current = false;
        return;
      }
    } else {
      autoStopAfterRecordRef.current = false;
    }

    const recCanvas = recordCanvasRef.current || document.createElement('canvas');
    recordCanvasRef.current = recCanvas;

    const sourceEl = isBrowserCam ? videoRef.current : mjpegImgRef.current;
    const width = (isBrowserCam ? sourceEl?.videoWidth : sourceEl?.naturalWidth) || 960;
    const height = (isBrowserCam ? sourceEl?.videoHeight : sourceEl?.naturalHeight) || 540;
    recCanvas.width = width;
    recCanvas.height = height;

    if (typeof recCanvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      setCamError('Browser video recording (MediaRecorder) is unavailable in this browser.');
      return;
    }

    const ctx = recCanvas.getContext('2d');
    recordedChunksRef.current = [];
    recordStatsRef.current = { maxPersons: 0, helmets: 0, violations: 0 };
    recordStartTimeRef.current = Date.now();
    recordingRef.current = true;
    setRecording(true);
    setRecordSecondsLeft(RECORD_DURATION_SECONDS);

    const drawComposite = () => {
      if (!recordingRef.current) return;
      ctx.fillStyle = '#060c18';
      ctx.fillRect(0, 0, width, height);

      const media = isBrowserCam ? videoRef.current : mjpegImgRef.current;
      if (media && ((isBrowserCam && media.readyState >= 2) || (!isBrowserCam && media.complete))) {
        ctx.drawImage(media, 0, 0, width, height);
      }

      // Draw latest bounding boxes cleanly into the recorded footage
      if (isBrowserCam && latestDetectionsRef.current.length > 0) {
        drawBoxesOntoContext(ctx, width, height, latestDetectionsRef.current);
      }

      // Subtle recording stamp header inside video
      const elapsed = Math.min(
        RECORD_DURATION_SECONDS,
        Math.floor((Date.now() - recordStartTimeRef.current) / 1000)
      );
      ctx.fillStyle = 'rgba(11, 20, 38, 0.78)';
      ctx.fillRect(0, 0, width, 32);
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(16, 16, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 13px Inter, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `VISTA AI DETECTION  |  ${selectedCamera.name}  |  ${formatDurationClock(elapsed)} / ${formatDurationClock(RECORD_DURATION_SECONDS)}  |  ${new Date().toLocaleTimeString()}`,
        28,
        16
      );

      recordLoopRafRef.current = requestAnimationFrame(drawComposite);
    };

    drawComposite();

    const stream = recCanvas.captureStream(20);
    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = supportedMime
      ? new MediaRecorder(stream, { mimeType: supportedMime, videoBitsPerSecond: 2000000 })
      : new MediaRecorder(stream);

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const durationSec = Math.max(
        1,
        Math.min(RECORD_DURATION_SECONDS, Math.round((Date.now() - recordStartTimeRef.current) / 1000))
      );
      const blob = new Blob(recordedChunksRef.current, { type: supportedMime || 'video/webm' });
      if (blob.size > 0) {
        setUploadingRec(true);
        try {
          const fd = new FormData();
          fd.append('file', blob, `vista_1m_${Date.now()}.webm`);
          fd.append('camera_id', selectedCamera.id);
          fd.append('camera_name', selectedCamera.name);
          fd.append('zone', selectedCamera.zone || 'Workspace');
          fd.append('duration_seconds', String(durationSec));
          fd.append('persons_detected', String(recordStatsRef.current.maxPersons));
          fd.append('helmets_detected', String(recordStatsRef.current.helmets));
          fd.append('violations_count', String(recordStatsRef.current.violations));
          await uploadRecording(fd);
          await fetchRecordings();
          setRecordingMsg(`Recorded ${durationSec}s detection footage saved to archive.`);
        } catch (err) {
          setCamError(err.message || 'Failed to save recorded footage.');
        } finally {
          setUploadingRec(false);
        }
      }

      if (autoStopAfterRecordRef.current && detectingRef.current) {
        autoStopAfterRecordRef.current = false;
        await stopDetection();
      }
    };

    recorder.start(500);

    recordTimerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartTimeRef.current) / 1000);
      const left = Math.max(0, RECORD_DURATION_SECONDS - elapsed);
      setRecordSecondsLeft(left);
      if (left <= 0) {
        stopRecording();
      }
    }, 250);
  };

  const handleSwitchCamera = async () => {
    if (isBrowserCam && browserDevices.length > 1) {
      const nextIdx = (activeDeviceIdx + 1) % browserDevices.length;
      setActiveDeviceIdx(nextIdx);
      if (camStatus === 'connected') {
        await connectBrowserWebcam(nextIdx);
      }
      return;
    }

    if (cameras.length > 1) {
      const currIdx = cameras.findIndex((c) => c.id === selectedCamera.id);
      const nextCam = cameras[(currIdx + 1) % cameras.length];
      await disconnectCurrentCamera();
      setSelectedCamId(nextCam.id);
    } else {
      setCamError('No additional connected camera device detected to switch to.');
    }
  };

  const handleToggleFullscreen = async () => {
    if (!stageRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await stageRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      setCamError('Fullscreen mode is not supported in this browser view.');
    }
  };

  const handleCameraSelectChange = async (e) => {
    const newId = e.target.value;
    await disconnectCurrentCamera();
    setSelectedCamId(newId);
    setCamError('');
  };

  const handleQuickWeightUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingModel(true);
    setUploadMsg('');
    try {
      const res = await uploadModelWeights(file);
      onModelUpdated(res.model_status);
      setUploadMsg(
        res.model_status.ready
          ? `Loaded '${res.uploaded_file}' successfully.`
          : res.model_status.error_detail
      );
    } catch (err) {
      setUploadMsg(err.message || 'Model upload failed.');
    } finally {
      setUploadingModel(false);
    }
  };

  const handleDeleteRecording = async (id) => {
    try {
      await deleteRecording(id);
      await fetchRecordings();
    } catch (err) {
      setCamError(err.message || 'Unable to delete recording.');
    }
  };

  const handleCapturePhoto = async () => {
    setPhotoMsg('');
    setCamError('');

    if (camStatus !== 'connected') {
      const ok = await handleConnect();
      if (!ok) return;
      if (isBrowserCam && videoRef.current && videoRef.current.readyState < 2) {
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
    }

    const media = isBrowserCam ? videoRef.current : mjpegImgRef.current;
    const ready = isBrowserCam
      ? Boolean(media && media.readyState >= 2)
      : Boolean(media && media.complete && media.naturalWidth > 0);
    if (!ready) {
      setCamError('Camera frame is not ready yet. Wait a moment and click Capture Photo again.');
      return;
    }

    setCapturingPhoto(true);
    try {
      const snapCanvas = snapshotCanvasRef.current || document.createElement('canvas');
      snapshotCanvasRef.current = snapCanvas;
      const nativeW = (isBrowserCam ? media.videoWidth : media.naturalWidth) || 960;
      const nativeH = (isBrowserCam ? media.videoHeight : media.naturalHeight) || 540;
      const scale = nativeW > 960 ? 960 / nativeW : 1;
      snapCanvas.width = Math.round(nativeW * scale);
      snapCanvas.height = Math.round(nativeH * scale);
      const ctx = snapCanvas.getContext('2d');
      ctx.drawImage(media, 0, 0, snapCanvas.width, snapCanvas.height);

      const res = await capturePhoto({
        camera_id: selectedCamera.id,
        camera_name: selectedCamera.name,
        zone: selectedCamera.zone || 'Workspace',
        source_canvas: snapCanvas,
      });

      await fetchPhotos();
      if (res?.detection) {
        drawDetectionsOnCanvas(res.detection.detections || []);
        setTelemetry({
          persons: res.detection.persons || 0,
          helmets: res.detection.helmets || 0,
          no_helmets: res.detection.no_helmets || 0,
          uncertain: res.detection.uncertain || 0,
          inference_ms: res.detection.inference_ms || 0,
          detections: res.detection.detections || [],
        });
      }
      setPhotoMsg(
        `Photo saved to Supabase Storage (${res?.detection?.persons ?? 0} person(s): ${
          res?.detection?.helmets ?? 0
        } Helmet, ${res?.detection?.no_helmets ?? 0} No Helmet, ${
          res?.detection?.uncertain ?? 0
        } Uncertain).`
      );
    } catch (err) {
      setCamError(err.message || 'Failed to capture and upload photo to Supabase Storage.');
    } finally {
      setCapturingPhoto(false);
    }
  };

  const handleDeletePhoto = async (id) => {
    try {
      await deletePhoto(id);
      if (inspectedPhoto?.id === id) {
        setInspectedPhoto(null);
      }
      await fetchPhotos();
    } catch (err) {
      setCamError(err.message || 'Unable to delete photo.');
    }
  };

  return (
    <div className="dash-section">
      {/* Camera Control Bar */}
      <div className="dash-card live-toolbar">
        <div className="live-toolbar__left">
          <div className="live-select-group">
            <label htmlFor="live-camera-select" className="live-select-label">
              Camera Source
            </label>
            <select
              id="live-camera-select"
              className="dash-select"
              value={selectedCamera.id}
              onChange={handleCameraSelectChange}
            >
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name} (
                  {cam.source_type === 'browser_webcam'
                    ? 'Webcam / USB'
                    : cam.source_type === 'opencv_usb'
                      ? `USB #${cam.source_uri}`
                      : 'IP / RTSP'}
                  )
                </option>
              ))}
            </select>
          </div>

          <span
            className={`cam-status-pill cam-status-pill--${
              detecting ? 'detecting' : camStatus
            }`}
          >
            <span className="cam-status-dot" />
            {detecting
              ? 'AI Detection Active'
              : camStatus === 'connected'
                ? 'Camera Connected'
                : camStatus === 'connecting'
                  ? 'Connecting...'
                  : camStatus === 'error'
                    ? 'Connection Error'
                    : 'Disconnected'}
          </span>

          {recording && (
            <span className="rec-timer-pill">
              <Circle size={9} fill="#ef4444" color="#ef4444" />
              REC {formatDurationClock(recordSecondsLeft)}
            </span>
          )}
        </div>

        <div className="live-toolbar__actions">
          {camStatus !== 'connected' ? (
            <button
              type="button"
              className="btn btn-primary dash-btn-sm"
              onClick={handleConnect}
              disabled={camStatus === 'connecting'}
            >
              <Video size={15} />
              {camStatus === 'connecting' ? 'Connecting...' : 'Connect Camera'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-glass dash-btn-sm"
              onClick={disconnectCurrentCamera}
            >
              <VideoOff size={15} />
              Disconnect
            </button>
          )}

          {!detecting ? (
            <>
              <button
                type="button"
                className="btn btn-console dash-btn-sm"
                onClick={handleStartDetection}
                disabled={camStatus !== 'connected'}
              >
                <Play size={15} />
                Start Detection
              </button>
              <button
                type="button"
                className="btn btn-primary dash-btn-sm"
                onClick={startTimedRecording}
                disabled={uploadingRec}
              >
                <Circle size={13} fill="#ef4444" color="#ef4444" />
                {uploadingRec ? 'Saving Clip...' : 'Detect & Record (1 min)'}
              </button>
            </>
          ) : (
            <>
              {!recording ? (
                <button
                  type="button"
                  className="btn btn-primary dash-btn-sm"
                  onClick={startTimedRecording}
                >
                  <Circle size={13} fill="#ef4444" color="#ef4444" />
                  Record 1 min Clip
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-glass dash-btn-sm"
                  onClick={stopRecording}
                >
                  <Square size={14} />
                  Stop &amp; Save ({formatDurationClock(recordSecondsLeft)})
                </button>
              )}
              <button
                type="button"
                className="btn btn-danger dash-btn-sm"
                onClick={stopDetection}
              >
                <Square size={15} />
                Stop Detection
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={handleCapturePhoto}
            disabled={capturingPhoto}
            title="Capture an annotated photo and store it in Supabase Storage"
          >
            <Camera size={15} />
            {capturingPhoto ? 'Saving Photo...' : 'Capture Photo'}
          </button>

          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={handleSwitchCamera}
            title="Switch between available cameras"
          >
            <RefreshCw size={15} />
            Switch Camera
          </button>

          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={handleToggleFullscreen}
            title="Toggle Full Screen"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            Full Screen
          </button>
        </div>
      </div>

      {/* Missing Weights Card (Shown Only When Strict YOLO Mode Blocks Detection) */}
      {modelStatus && !modelStatus.ready && (
        <div className="dash-card model-setup-card">
          <div className="model-setup-card__head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Cpu size={20} color="#f59e0b" />
              <div>
                <h3 className="model-setup-card__title">
                  {modelStatus.status === 'strict_yolo_offline'
                    ? 'Strict YOLO (.pt) Mode Active — Switch to Auto or Connect Python Backend'
                    : `Trained YOLO Helmet Model Weights Required (${modelStatus.status})`}
                </h3>
                <p className="model-setup-card__err">{modelStatus.error_detail}</p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <label className="btn btn-primary dash-btn-sm" style={{ cursor: 'pointer' }}>
                <Upload size={14} />
                {uploadingModel ? 'Uploading...' : 'Upload .pt Weights'}
                <input
                  type="file"
                  accept=".pt"
                  style={{ display: 'none' }}
                  onChange={handleQuickWeightUpload}
                  disabled={uploadingModel}
                />
              </label>
              <button
                type="button"
                className="btn btn-glass dash-btn-sm"
                onClick={onNavigateSettings}
              >
                Open Model Settings
              </button>
            </div>
          </div>

          <ul className="model-setup-card__steps">
            {(modelStatus.setup_instructions || []).map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>
          {uploadMsg && <p className="model-setup-card__msg">{uploadMsg}</p>}
        </div>
      )}

      {recordingMsg && (
        <div className="dash-banner dash-banner--ok">
          <div className="dash-banner__left">
            <Film size={18} />
            <span>{recordingMsg}</span>
          </div>
        </div>
      )}

      {photoMsg && (
        <div className="dash-banner dash-banner--ok">
          <div className="dash-banner__left">
            <Camera size={18} />
            <span>{photoMsg}</span>
          </div>
        </div>
      )}

      {camError && (
        <div className="dash-banner dash-banner--error" role="alert">
          <div className="dash-banner__left">
            <AlertCircle size={18} />
            <span>{camError}</span>
          </div>
        </div>
      )}

      {/* Main Live Video + Telemetry Grid */}
      <div className="live-grid">
        <div ref={stageRef} className="dash-card live-stage">
          <div className="live-stage__header">
            <div className="live-stage__id">
              <span className={`live-rec-dot ${camStatus === 'connected' ? 'is-live' : ''}`} />
              <span>
                {selectedCamera.name} — {selectedCamera.zone}
              </span>
              {isBrowserCam && browserDevices[activeDeviceIdx]?.label && (
                <span className="live-device-chip">{browserDevices[activeDeviceIdx].label}</span>
              )}
              {recording && (
                <span className="rec-timer-pill">
                  REC {formatDurationClock(recordSecondsLeft)}
                </span>
              )}
            </div>
            <div className="live-stage__metrics">
              <span>Inference: {telemetry.inference_ms} ms</span>
              <span>
                Engine:{' '}
                {modelStatus?.active_engine === 'yolo'
                  ? 'YOLOv8 (.pt) Ready'
                  : modelStatus?.active_engine === 'yolov8_onnx'
                    ? 'YOLOv8 (100e ONNX)'
                    : 'Not Loaded'}
              </span>
            </div>
          </div>

          <div className="live-stage__viewport">
            {isBrowserCam ? (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="live-stage__media"
                  onLoadedMetadata={() => {
                    if (videoRef.current && overlayCanvasRef.current) {
                      overlayCanvasRef.current.width = videoRef.current.videoWidth || 640;
                      overlayCanvasRef.current.height = videoRef.current.videoHeight || 480;
                    }
                  }}
                />
                <canvas ref={overlayCanvasRef} className="live-stage__canvas" />
              </>
            ) : camStatus === 'connected' ? (
              <img
                ref={mjpegImgRef}
                src={`${getCameraStreamUrl(selectedCamera.id)}?t=${streamNonce}`}
                alt={`Live feed from ${selectedCamera.name}`}
                className="live-stage__media"
              />
            ) : null}

            {camStatus !== 'connected' && (
              <div className="live-stage__placeholder">
                <Video size={42} color="#3b82f6" />
                <h4>Camera Feed Disconnected</h4>
                <p>
                  Click <strong>Connect Camera</strong> or <strong>Detect &amp; Record (1 min)</strong>{' '}
                  above to open your webcam or configured camera stream.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right Live Telemetry & Captured Violations Panel */}
        <div className="live-sidebar">
          <div className="dash-card dash-panel">
            <h3 className="dash-panel__title" style={{ marginBottom: 14 }}>
              Live Frame Telemetry
            </h3>
            <div className="telemetry-mini-grid">
              <div className="telemetry-stat">
                <span className="telemetry-stat__label">In Frame</span>
                <span className="telemetry-stat__val">{telemetry.persons}</span>
              </div>
              <div className="telemetry-stat telemetry-stat--green">
                <span className="telemetry-stat__label">Helmet Detected</span>
                <span className="telemetry-stat__val">{telemetry.helmets}</span>
              </div>
              <div className="telemetry-stat telemetry-stat--red">
                <span className="telemetry-stat__label">No Helmet</span>
                <span className="telemetry-stat__val">{telemetry.no_helmets}</span>
              </div>
              <div className="telemetry-stat telemetry-stat--yellow">
                <span className="telemetry-stat__label">Uncertain</span>
                <span className="telemetry-stat__val">{telemetry.uncertain || 0}</span>
              </div>
              <div className="telemetry-stat" style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="telemetry-stat__label">Inference Latency</span>
                <span className="telemetry-stat__val" style={{ fontSize: '1.05rem' }}>
                  {telemetry.inference_ms}ms
                </span>
              </div>
            </div>

            {telemetry.detections.length > 0 && (
              <div className="live-box-list">
                {telemetry.detections.map((d, idx) => {
                  const isUncertain = Boolean(d.is_uncertain) || d.status === 'uncertain';
                  const isVio = !isUncertain && Boolean(d.is_violation);
                  const clsName = isUncertain ? 'is-uncertain' : isVio ? 'is-alert' : 'is-safe';
                  return (
                    <div
                      key={`${d.track_id}-${idx}`}
                      className={`live-box-item ${clsName}`}
                      title={d.reason || ''}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        {isUncertain ? (
                          <HelpCircle size={14} />
                        ) : isVio ? (
                          <ShieldAlert size={14} />
                        ) : (
                          <ShieldCheck size={14} />
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.label} ({d.track_id})
                          {d.helmet_color && d.helmet_color !== 'none' && d.helmet_color !== 'unknown'
                            ? ` • ${d.helmet_color}`
                            : ''}
                        </span>
                      </span>
                      <strong>
                        {Number(d.confidence_pct || 0) > 0
                          ? `${Number(d.confidence_pct).toFixed(1)}%`
                          : '—'}
                      </strong>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="dash-card dash-panel">
            <h3 className="dash-panel__title" style={{ marginBottom: 10 }}>
              Session Evidence Captured
            </h3>
            {sessionViolations.length === 0 ? (
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                Confirmed &ldquo;No Helmet Detected&rdquo; violations during this live session
                will appear here automatically (deduplicated via object tracking &amp; cooldown).
              </p>
            ) : (
              <div className="session-vio-list">
                {sessionViolations.map((v) => (
                  <div key={v.id} className="session-vio-item">
                    <img
                      src={getViolationImageUrl(v)}
                      alt={`Evidence ${v.id}`}
                      className="session-vio-item__img"
                    />
                    <div className="session-vio-item__meta">
                      <div className="session-vio-item__title">
                        No Helmet ({Math.round(v.confidence * 1000) / 10}%)
                      </div>
                      <div className="session-vio-item__sub">{formatDateTime(v.detected_at)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      onClick={() => onInspectViolation(v)}
                    >
                      <Eye size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recorded 1-Minute Detection Footage Archive */}
      <div className="dash-card dash-panel">
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Recorded Detection Footage</h3>
            <p className="dash-panel__sub">
              Saved camera clips with live bounding boxes, duration, and detection summaries
            </p>
          </div>
        </div>

        {recordings.length === 0 ? (
          <div className="dash-empty-box">
            <Film size={30} color="#60a5fa" />
            <h4>No Recorded Footage Yet</h4>
            <p>
              Click <strong>Detect &amp; Record (1 min)</strong> above to capture a 1-minute video
              with live AI helmet detection overlays.
            </p>
          </div>
        ) : (
          <div className="recordings-grid">
            {recordings.map((rec) => (
              <div key={rec.id} className="recording-card">
                <video
                  src={getRecordingVideoUrl(rec)}
                  controls
                  preload="metadata"
                  className="recording-card__video"
                />
                <div className="recording-card__body">
                  <div className="recording-card__top">
                    <strong>{rec.camera_name}</strong>
                    <span className="rec-duration-chip">{rec.duration_seconds}s</span>
                  </div>
                  <div className="recording-card__meta">
                    <span>{formatDateTime(rec.recorded_at)}</span>
                    <span>
                      Persons: {rec.persons_detected} • Violations: {rec.violations_count}
                    </span>
                  </div>
                  <div className="recording-card__actions">
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      disabled={!getRecordingVideoUrl(rec, true)}
                      onClick={() =>
                        downloadStorageAsset(
                          getRecordingVideoUrl(rec, true),
                          rec.video_file || `vista-recording-${rec.id}.webm`
                        )
                      }
                    >
                      <Download size={13} />
                      Download
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline dash-btn-xs"
                      onClick={() => handleDeleteRecording(rec.id)}
                    >
                      <Trash2 size={13} />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Captured Photos Archive (Supabase Storage) */}
      <div className="dash-card dash-panel">
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Captured Photos (Supabase Storage)</h3>
            <p className="dash-panel__sub">
              Snapshots stored securely in Supabase Storage with AI detection overlays and metadata
            </p>
          </div>
        </div>

        {photos.length === 0 ? (
          <div className="dash-empty-box">
            <ImageIcon size={30} color="#60a5fa" />
            <h4>No Captured Photos Yet</h4>
            <p>
              Click <strong>Capture Photo</strong> above to save an annotated snapshot directly to
              Supabase Storage.
            </p>
          </div>
        ) : (
          <div className="captured-photos-grid">
            {photos.map((photo) => (
              <div key={photo.id} className="photo-card">
                <button
                  type="button"
                  className="photo-card__img-btn"
                  onClick={() => setInspectedPhoto(photo)}
                  title="Inspect photo"
                >
                  <img
                    src={getPhotoImageUrl(photo)}
                    alt={`Captured photo from ${photo.camera_name}`}
                    className="photo-card__img"
                    loading="lazy"
                  />
                </button>
                <div className="photo-card__body">
                  <div className="photo-card__top">
                    <strong>{photo.camera_name}</strong>
                    <span className="photo-badge-chip">{photo.persons_detected} detected</span>
                  </div>
                  <div className="photo-card__meta">
                    <span>{formatDateTime(photo.captured_at)}</span>
                    <span>
                      Helmets: {photo.helmets_detected} • No Helmet: {photo.no_helmets_detected}
                      {Math.max(
                        0,
                        (photo.persons_detected || 0) -
                          (photo.helmets_detected || 0) -
                          (photo.no_helmets_detected || 0)
                      ) > 0
                        ? ` • Uncertain: ${Math.max(
                            0,
                            (photo.persons_detected || 0) -
                              (photo.helmets_detected || 0) -
                              (photo.no_helmets_detected || 0)
                          )}`
                        : ''}
                    </span>
                  </div>
                  <div className="photo-card__actions">
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      onClick={() => setInspectedPhoto(photo)}
                    >
                      <Eye size={13} />
                      View
                    </button>
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      onClick={() =>
                        downloadStorageAsset(
                          getPhotoImageUrl(photo, true),
                          photo.image_file || `vista-photo-${photo.id}.jpg`
                        )
                      }
                    >
                      <Download size={13} />
                      Download
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline dash-btn-xs"
                      onClick={() => handleDeletePhoto(photo.id)}
                    >
                      <Trash2 size={13} />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {inspectedPhoto && (
        <div
          className="dash-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setInspectedPhoto(null)}
        >
          <div className="dash-modal dash-modal--wide" onClick={(e) => e.stopPropagation()}>
            <div className="dash-modal__head">
              <div>
                <h3>Captured Detection Photo</h3>
                <p>
                  {inspectedPhoto.camera_name} ({inspectedPhoto.zone}) •{' '}
                  {formatDateTime(inspectedPhoto.captured_at)}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setInspectedPhoto(null)}
                aria-label="Close photo preview"
              >
                <X size={18} />
              </button>
            </div>

            <div className="evidence-modal-img-wrap">
              <img
                src={getPhotoImageUrl(inspectedPhoto)}
                alt={`Captured photo ${inspectedPhoto.id}`}
                className="evidence-modal-img"
              />
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
                marginTop: 14,
              }}
            >
              <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                Persons: <strong>{inspectedPhoto.persons_detected}</strong> • Helmets:{' '}
                <strong>{inspectedPhoto.helmets_detected}</strong> • No Helmet:{' '}
                <strong>{inspectedPhoto.no_helmets_detected}</strong>
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary dash-btn-sm"
                  onClick={() =>
                    downloadStorageAsset(
                      getPhotoImageUrl(inspectedPhoto, true),
                      inspectedPhoto.image_file || `vista-photo-${inspectedPhoto.id}.jpg`
                    )
                  }
                >
                  <Download size={15} />
                  Download JPG
                </button>
                <button
                  type="button"
                  className="btn btn-danger dash-btn-sm"
                  onClick={() => handleDeletePhoto(inspectedPhoto.id)}
                >
                  <Trash2 size={15} />
                  Delete Photo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
