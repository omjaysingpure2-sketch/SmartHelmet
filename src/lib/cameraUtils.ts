export interface CameraDeviceOption {
  deviceId: string;
  label: string;
  friendlyType: 'integrated' | 'usb' | 'front' | 'back' | 'phone_link' | 'other';
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const touchMac = /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
  return mobileUa || touchMac;
}

export function getDefaultFacingMode(mobile: boolean): 'user' | 'environment' {
  // Laptop/desktop: MUST default to built-in front/user webcam (never rear phone camera).
  // Android/mobile phone: default to rear camera for road traffic detection.
  return mobile ? 'environment' : 'user';
}

function classifyCameraLabel(label: string): CameraDeviceOption['friendlyType'] {
  const lower = label.toLowerCase();
  if (/continuity|iphone|phone link|droidcam|iriun|camo|virtual|obs/.test(lower)) {
    return 'phone_link';
  }
  if (/integrated|built-in|facetime|internal|laptop|notebook|hp truevision|hd webcam|chicony|bison|surface/.test(lower)) {
    return 'integrated';
  }
  if (/back|rear|environment|world|ultra wide|telephoto|camera2 0/.test(lower)) {
    return 'back';
  }
  if (/front|user|selfie|truedepth|camera2 1/.test(lower)) {
    return 'front';
  }
  if (/usb|external|logitech|webcam|hd pro|brio|c920|c922/.test(lower)) {
    return 'usb';
  }
  return 'other';
}

export function formatCameraLabel(device: MediaDeviceInfo, index: number, mobile: boolean): CameraDeviceOption {
  const raw = (device.label || '').trim();
  const friendlyType = classifyCameraLabel(raw);

  if (raw) {
    return {
      deviceId: device.deviceId,
      label: raw,
      friendlyType,
    };
  }

  if (mobile) {
    return {
      deviceId: device.deviceId,
      label: index === 0 ? 'Back Camera' : index === 1 ? 'Front Camera' : `Camera ${index + 1}`,
      friendlyType: index === 0 ? 'back' : index === 1 ? 'front' : 'other',
    };
  }

  return {
    deviceId: device.deviceId,
    label: index === 0 ? 'Integrated Webcam' : `USB / External Camera ${index + 1}`,
    friendlyType: index === 0 ? 'integrated' : 'other',
  };
}

export function pickPreferredCameraId(
  options: CameraDeviceOption[],
  mobile: boolean
): string | null {
  if (options.length === 0) return null;

  if (!mobile) {
    const integrated = options.find((c) => c.friendlyType === 'integrated');
    if (integrated) return integrated.deviceId;
    const front = options.find((c) => c.friendlyType === 'front');
    if (front) return front.deviceId;
    const nonPhone = options.find((c) => c.friendlyType !== 'phone_link' && c.friendlyType !== 'back');
    if (nonPhone) return nonPhone.deviceId;
    return options[0].deviceId;
  }

  // Mobile: prefer rear/back camera for traffic detection
  const back = options.find((c) => c.friendlyType === 'back');
  return back ? back.deviceId : options[0].deviceId;
}

export function buildVideoConstraints(params: {
  deviceId?: string | null;
  facingMode?: 'user' | 'environment';
  relaxed?: boolean;
}): MediaStreamConstraints {
  if (params.deviceId) {
    return {
      audio: false,
      video: params.relaxed
        ? { deviceId: { exact: params.deviceId } }
        : {
            deviceId: { exact: params.deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
    };
  }

  const mode = params.facingMode || 'user';
  if (params.relaxed) {
    return { audio: false, video: true };
  }

  return {
    audio: false,
    video: {
      facingMode: { ideal: mode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  };
}

/**
 * Waits for video metadata and verifies that actual video frames (videoWidth/videoHeight > 0)
 * arrive instead of leaving a silent black screen.
 */
export async function waitForVideoReadyAndPlay(
  video: HTMLVideoElement,
  stream: MediaStream,
  timeoutMs = 5000
): Promise<{ width: number; height: number }> {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 1 && video.videoWidth > 0) {
      resolve();
      return;
    }

    const timer = window.setTimeout(() => {
      cleanup();
      // Proceed to check videoWidth after play() below rather than rejecting prematurely
      resolve();
    }, timeoutMs);

    const onLoaded = () => {
      cleanup();
      resolve();
    };

    const onErr = () => {
      cleanup();
      reject(new Error('The video preview element failed to decode frames from the camera stream.'));
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };

    video.addEventListener('loadedmetadata', onLoaded, { once: true });
    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('error', onErr, { once: true });
  });

  try {
    await video.play();
  } catch (playErr) {
    const msg = playErr instanceof Error ? playErr.message : String(playErr);
    throw new Error(`Camera stream opened, but video playback was blocked by the browser: ${msg}`);
  }

  // Wait briefly for first real decoded frame if metadata fired before frame buffer filled
  const frameDeadline = Date.now() + 2500;
  while ((video.videoWidth === 0 || video.videoHeight === 0) && Date.now() < frameDeadline) {
    await new Promise((r) => window.setTimeout(r, 120));
  }

  if (video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error(
      'Camera opened, but no video frames are arriving (black screen). Close other camera apps (Zoom/Teams/Camera), check the physical privacy shutter, or select another camera from the dropdown.'
    );
  }

  return { width: video.videoWidth, height: video.videoHeight };
}

export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore already stopped tracks
    }
  });
}

export function mapCameraError(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'Unable to access the camera on this device.';
  }
  const name = 'name' in err ? String((err as { name?: string }).name) : '';
  const message = 'message' in err ? String((err as { message?: string }).message) : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    const mobileHint = isMobileDevice()
      ? 'On Android Chrome, tap the lock/tune icon beside the address bar → Permissions → Camera → Allow (and check Android Settings → Apps → Chrome → Permissions).'
      : 'Allow Camera access in your browser site settings (and Windows/macOS Privacy settings → Camera), then click Start Camera again.';
    return `NotAllowedError: Camera permission denied. ${mobileHint}`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'NotFoundError: No camera detected on this device. Connect a webcam or use Upload Image / Upload Video.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'NotReadableError: The camera is already being used by another application (such as Zoom, Teams, or the Camera app). Close it and try again.';
  }
  if (name === 'OverconstrainedError') {
    return 'OverconstrainedError: Unsupported camera settings requested for this device. Try selecting another camera or restarting with defaults.';
  }
  if (name === 'SecurityError') {
    return 'SecurityError: Camera access requires a secure HTTPS connection (or localhost on desktop).';
  }
  return message || 'Failed to open the camera stream.';
}
