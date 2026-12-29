import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DM_VOICE_MAX_BYTES,
  DM_VOICE_MAX_DURATION_MS,
  DM_VOICE_MIN_DURATION_MS,
  isAllowedDmVoiceMimeType,
  normalizeDmAudioMimeType,
} from '../services/storage';

export interface RecordedVoiceClip {
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
}

export type VoiceRecorderStatus = 'idle' | 'requesting' | 'recording' | 'preview';

// Prioritize AAC in MP4 first so recordings play reliably across iPhone/Safari,
// Android, and modern desktop browsers, then gracefully fall back to WebM/Ogg Opus.
const PREFERRED_MIME_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

export function pickSupportedVoiceMimeType(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return '';
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore browser-specific errors probing codecs
    }
  }
  return '';
}

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

function getMicrophoneErrorMessage(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '')
      : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission denied. Please allow microphone access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy or being used by another app.';
  }
  if (name === 'SecurityError') {
    return 'Microphone access requires a secure HTTPS connection.';
  }
  return 'Could not start voice recording. Please check your microphone and try again.';
}

export function useDmVoiceRecorder() {
  const [status, setStatus] = useState<VoiceRecorderStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [recordedClip, setRecordedClip] = useState<RecordedVoiceClip | null>(
    null
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const chosenMimeRef = useRef<string>('');
  const discardOnStopRef = useRef<boolean>(false);
  const stoppingRef = useRef<boolean>(false);
  const tickIntervalRef = useRef<number | null>(null);
  const autoStopTimeoutRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const clearTimers = useCallback(() => {
    if (tickIntervalRef.current !== null) {
      window.clearInterval(tickIntervalRef.current);
      tickIntervalRef.current = null;
    }
    if (autoStopTimeoutRef.current !== null) {
      window.clearTimeout(autoStopTimeoutRef.current);
      autoStopTimeoutRef.current = null;
    }
    if (levelRafRef.current !== null) {
      window.cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
  }, []);

  const releaseMediaResources = useCallback(() => {
    clearTimers();
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
    setAudioLevel(0);
  }, [clearTimers]);

  const revokePreviewClip = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setRecordedClip(null);
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || stoppingRef.current) return;
    if (recorder.state === 'inactive') return;
    stoppingRef.current = true;
    clearTimers();
    try {
      recorder.stop();
    } catch {
      stoppingRef.current = false;
      releaseMediaResources();
      setStatus('idle');
    }
  }, [clearTimers, releaseMediaResources]);

  const cancelRecording = useCallback(() => {
    discardOnStopRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      stoppingRef.current = true;
      clearTimers();
      try {
        recorder.stop();
      } catch {
        // Fallback cleanup below
        mediaRecorderRef.current = null;
        stoppingRef.current = false;
        discardOnStopRef.current = false;
        releaseMediaResources();
        setElapsedMs(0);
        setStatus('idle');
      }
      return;
    }
    mediaRecorderRef.current = null;
    stoppingRef.current = false;
    discardOnStopRef.current = false;
    chunksRef.current = [];
    releaseMediaResources();
    setElapsedMs(0);
    setStatus('idle');
  }, [clearTimers, releaseMediaResources]);

  const discardClip = useCallback(() => {
    revokePreviewClip();
    setElapsedMs(0);
    setError(null);
    setStatus('idle');
  }, [revokePreviewClip]);

  const clearAll = useCallback(() => {
    cancelRecording();
    revokePreviewClip();
    setError(null);
  }, [cancelRecording, revokePreviewClip]);

  const startRecording = useCallback(async () => {
    if (status === 'requesting' || status === 'recording') return;
    setError(null);

    if (!isVoiceRecordingSupported()) {
      setError(
        'Voice recording is not supported in this browser. Please use a modern browser on HTTPS.'
      );
      return;
    }

    revokePreviewClip();
    setElapsedMs(0);
    setStatus('requesting');
    discardOnStopRef.current = false;
    stoppingRef.current = false;
    chunksRef.current = [];

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      setStatus('idle');
      setError(getMicrophoneErrorMessage(err));
      return;
    }

    streamRef.current = stream;

    const preferredMime = pickSupportedVoiceMimeType();
    chosenMimeRef.current = preferredMime;

    let recorder: MediaRecorder;
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
        chosenMimeRef.current = recorder.mimeType || '';
      } catch (err) {
        releaseMediaResources();
        setStatus('idle');
        setError(getMicrophoneErrorMessage(err));
        return;
      }
    }

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      discardOnStopRef.current = true;
      mediaRecorderRef.current = null;
      stoppingRef.current = false;
      releaseMediaResources();
      setElapsedMs(0);
      setStatus('idle');
      setError('Recording failed. Please try again.');
    };

    recorder.onstop = () => {
      const wasDiscarded = discardOnStopRef.current;
      const recordedChunks = chunksRef.current;
      const rawElapsed = startedAtRef.current
        ? Date.now() - startedAtRef.current
        : 0;
      const durationMs = Math.min(
        DM_VOICE_MAX_DURATION_MS,
        Math.max(0, Math.round(rawElapsed))
      );
      const rawMime =
        recorder.mimeType ||
        chosenMimeRef.current ||
        recordedChunks[0]?.type ||
        '';

      chunksRef.current = [];
      mediaRecorderRef.current = null;
      stoppingRef.current = false;
      discardOnStopRef.current = false;
      releaseMediaResources();

      if (wasDiscarded) {
        setElapsedMs(0);
        setStatus('idle');
        return;
      }

      if (recordedChunks.length === 0) {
        setElapsedMs(0);
        setStatus('idle');
        setError('Recording was empty. Please try again.');
        return;
      }

      if (durationMs < DM_VOICE_MIN_DURATION_MS) {
        setElapsedMs(0);
        setStatus('idle');
        setError('Recording is too short. Please record at least 1 second.');
        return;
      }

      const normalizedMime = normalizeDmAudioMimeType(rawMime);
      if (!isAllowedDmVoiceMimeType(normalizedMime)) {
        setElapsedMs(0);
        setStatus('idle');
        setError(
          'Your browser recorded an unsupported audio format. Please try another browser.'
        );
        return;
      }

      const blob = new Blob(recordedChunks, { type: normalizedMime });
      if (blob.size <= 0) {
        setElapsedMs(0);
        setStatus('idle');
        setError('Recording was empty. Please try again.');
        return;
      }
      if (blob.size > DM_VOICE_MAX_BYTES) {
        setElapsedMs(0);
        setStatus('idle');
        setError('Voice message size must be 5 MB or smaller.');
        return;
      }

      const previewUrl = URL.createObjectURL(blob);
      previewUrlRef.current = previewUrl;
      setElapsedMs(durationMs);
      setRecordedClip({
        blob,
        previewUrl,
        mimeType: normalizedMime,
        durationMs,
        sizeBytes: blob.size,
      });
      setStatus('preview');
    };

    try {
      // Omit timeslice so iOS Safari emits a single well-formed audio/mp4 container
      recorder.start();
    } catch (err) {
      mediaRecorderRef.current = null;
      releaseMediaResources();
      setStatus('idle');
      setError(getMicrophoneErrorMessage(err));
      return;
    }

    startedAtRef.current = Date.now();
    setStatus('recording');

    // Optional live volume meter (fails gracefully if AudioContext is restricted)
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioContextCtor) {
        const audioCtx = new AudioContextCtor();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const updateLevel = () => {
          if (!audioCtxRef.current) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            sum += data[i];
          }
          const avg = sum / data.length / 255;
          setAudioLevel(Math.min(1, avg * 2.2));
          levelRafRef.current = window.requestAnimationFrame(updateLevel);
        };
        levelRafRef.current = window.requestAnimationFrame(updateLevel);
      }
    } catch {
      // Ignore AudioContext errors; recording still proceeds normally
    }

    tickIntervalRef.current = window.setInterval(() => {
      const elapsed = Math.min(
        DM_VOICE_MAX_DURATION_MS,
        Date.now() - startedAtRef.current
      );
      setElapsedMs(elapsed);
      if (elapsed >= DM_VOICE_MAX_DURATION_MS) {
        stopRecording();
      }
    }, 100);

    autoStopTimeoutRef.current = window.setTimeout(() => {
      setElapsedMs(DM_VOICE_MAX_DURATION_MS);
      stopRecording();
    }, DM_VOICE_MAX_DURATION_MS);
  }, [status, revokePreviewClip, releaseMediaResources, stopRecording]);

  useEffect(() => {
    return () => {
      discardOnStopRef.current = true;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore unmount stop errors
        }
      }
      releaseMediaResources();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [releaseMediaResources]);

  return {
    status,
    elapsedMs,
    audioLevel,
    error,
    setError,
    recordedClip,
    startRecording,
    stopRecording,
    cancelRecording,
    discardClip,
    clearAll,
    maxDurationMs: DM_VOICE_MAX_DURATION_MS,
  };
}
