"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Flashlight,
  ImagePlus,
  RefreshCw,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { captureVideoFrame } from "@/lib/image-processing";

type CameraStatus = "idle" | "starting" | "ready" | "denied" | "error";

type PassportCameraProps = {
  busy: boolean;
  hasResult: boolean;
  onImage: (image: Blob, source: "camera" | "file") => void;
  onReset: () => void;
};

type CameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  focusMode?: string[];
};

function stabilitySample(video: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 60;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const sample = new Uint8Array(canvas.width * canvas.height);
  let sum = 0;
  let squaredSum = 0;

  for (let index = 0, offset = 0; index < sample.length; index += 1, offset += 4) {
    const value = Math.round(
      pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114,
    );
    sample[index] = value;
    sum += value;
    squaredSum += value * value;
  }
  const mean = sum / sample.length;
  const deviation = Math.sqrt(Math.max(0, squaredSum / sample.length - mean * mean));
  return { sample, deviation };
}

function sampleDifference(left: Uint8Array, right: Uint8Array) {
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference += Math.abs(left[index] - right[index]);
  }
  return difference / left.length;
}

export function PassportCamera({
  busy,
  hasResult,
  onImage,
  onReset,
}: PassportCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [autoCapture, setAutoCapture] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchAvailable(false);
    setTorchOn(false);
    setStatus("idle");
  }, []);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {
      setErrorMessage("请再次点击开启摄像头");
    });
  }, [status]);

  async function startCamera(nextFacingMode = facingMode) {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("error");
      setErrorMessage("当前浏览器无法调用摄像头，请改用图片拍摄入口");
      return;
    }

    streamRef.current?.getTracks().forEach((track) => track.stop());
    setStatus("starting");
    setErrorMessage("");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: nextFacingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const capabilities = track.getCapabilities?.() as CameraCapabilities | undefined;
      setTorchAvailable(Boolean(capabilities?.torch));
      if (capabilities?.focusMode?.includes("continuous")) {
        await track
          .applyConstraints({
            advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
          })
          .catch(() => undefined);
      }
      setStatus("ready");
    } catch (error) {
      const isDenied =
        error instanceof DOMException &&
        (error.name === "NotAllowedError" || error.name === "SecurityError");
      setStatus(isDenied ? "denied" : "error");
      setErrorMessage(
        isDenied
          ? "摄像头权限已关闭，请在浏览器设置中允许访问"
          : "无法开启摄像头，请改用图片拍摄入口",
      );
    }
  }

  async function switchCamera() {
    const nextFacingMode = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextFacingMode);
    if (status === "ready") await startCamera(nextFacingMode);
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchAvailable) return;
    const nextTorch = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as MediaTrackConstraintSet],
      });
      setTorchOn(nextTorch);
    } catch {
      setErrorMessage("当前设备暂时无法调整补光灯");
    }
  }

  async function capture() {
    if (!videoRef.current || busy) return;
    try {
      const image = await captureVideoFrame(videoRef.current);
      onImage(image, "camera");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "拍摄失败，请重试");
    }
  }

  useEffect(() => {
    if (!autoCapture || status !== "ready" || busy || hasResult) return;
    let cancelled = false;
    let previous: Uint8Array | null = null;
    let stableFrames = 0;

    const timer = window.setInterval(async () => {
      if (cancelled || !videoRef.current || videoRef.current.readyState < 2) return;
      const current = stabilitySample(videoRef.current);
      if (!current) return;
      if (current.deviation < 18) {
        previous = current.sample;
        stableFrames = 0;
        return;
      }
      if (previous && sampleDifference(previous, current.sample) < 4.2) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
      }
      previous = current.sample;
      if (stableFrames >= 3) {
        setAutoCapture(false);
        const image = await captureVideoFrame(videoRef.current);
        if (!cancelled) onImage(image, "camera");
      }
    }, 650);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [autoCapture, busy, hasResult, onImage, status]);

  function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setErrorMessage("图片超过 20 MB，请重新拍摄");
      event.target.value = "";
      return;
    }
    onImage(file, "file");
    event.target.value = "";
  }

  return (
    <section className="camera-card" aria-label="护照摄像头">
      <div className={`camera-stage ${status === "ready" ? "is-ready" : ""}`}>
        <video
          ref={videoRef}
          className="camera-video"
          muted
          playsInline
          aria-label="摄像头实时画面"
        />
        {status !== "ready" && (
          <div className="camera-empty">
            <div className="camera-empty-icon">
              {status === "starting" ? <RefreshCw className="spin" size={28} /> : <Camera size={29} />}
            </div>
            <strong>
              {status === "starting" ? "正在开启摄像头" : status === "idle" ? "开启摄像头扫描护照" : "摄像头暂不可用"}
            </strong>
            {errorMessage && <span>{errorMessage}</span>}
            {status !== "starting" && (
              <button type="button" className="primary-button" onClick={() => startCamera()}>
                <Camera size={17} />
                开启摄像头
              </button>
            )}
          </div>
        )}

        {status === "ready" && (
          <>
            <div className="camera-finder" aria-hidden="true">
              <i /><i /><i /><i />
              <span>整页横放 · 底部机读码完整入框</span>
            </div>
            <div className="camera-status">
              <span><i /> LIVE</span>
              {autoCapture && <b><Sparkles size={13} />等待稳定画面</b>}
            </div>
          </>
        )}

        {busy && (
          <div className="camera-scanning">
            <ScanLine size={28} />
            <span>识别中</span>
          </div>
        )}
      </div>

      <div className="camera-toolbar">
        {status === "ready" ? (
          <>
            <button
              type="button"
              className="icon-button"
              onClick={() => galleryInputRef.current?.click()}
              title="从相册选择"
              aria-label="从相册选择"
              disabled={busy}
            >
              <ImagePlus size={19} />
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={switchCamera}
              title="切换摄像头"
              aria-label="切换摄像头"
              disabled={busy}
            >
              <RefreshCw size={19} />
            </button>
            <button
              type="button"
              className="shutter"
              onClick={capture}
              disabled={busy}
              aria-label="拍摄并识别"
              title="拍摄并识别"
            >
              <span />
            </button>
            <button
              type="button"
              className={`icon-button ${torchOn ? "is-active" : ""}`}
              onClick={toggleTorch}
              disabled={!torchAvailable || busy}
              title="补光灯"
              aria-label="补光灯"
            >
              <Flashlight size={19} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="secondary-button"
              onClick={() => galleryInputRef.current?.click()}
              disabled={busy}
            >
              <ImagePlus size={17} />
              从相册选择
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={busy}
            >
              <Camera size={17} />
              手机拍照
            </button>
          </>
        )}
        <input
          ref={galleryInputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={chooseFile}
        />
        <input
          ref={cameraInputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          onChange={chooseFile}
        />
      </div>

      <div className="camera-options">
        <label className={status === "ready" ? "" : "is-disabled"}>
          <input
            type="checkbox"
            checked={autoCapture}
            onChange={(event) => setAutoCapture(event.target.checked)}
            disabled={status !== "ready" || busy || hasResult}
          />
          <span className="toggle-track"><i /></span>
          <b>自动拍摄</b>
        </label>
        {status === "ready" && (
          <button type="button" className="text-button" onClick={stopCamera} disabled={busy}>
            <CameraOff size={15} />
            关闭
          </button>
        )}
        {hasResult && (
          <button type="button" className="text-button" onClick={onReset} disabled={busy}>
            <ScanLine size={15} />
            重新扫描
          </button>
        )}
      </div>
    </section>
  );
}
