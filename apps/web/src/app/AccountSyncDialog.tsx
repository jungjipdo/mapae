import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { shortHex } from '../data/liveProof';
import type { WorkspaceSnapshot } from '../domain/types';
import { useI18n } from '../i18n';
import { generateQrDataUrl } from '../lib/qr';
import { discoverWallets, signWorkspaceSiweOnce } from '../lib/wallet';
import { StatusChip } from '../ui';
import type { SnapshotMutation } from './AppShell';
import { CopyButton } from './passKit';

interface AccountSyncDialogProps {
  open: boolean;
  snapshot: WorkspaceSnapshot;
  mutate: SnapshotMutation;
  busy: boolean;
  onClose: () => void;
}

type PairState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; code: string; shortCode: string | null; pairUrl: string; expiresAt: string; qr: string | null }
  | { kind: 'error' };

function formatShortCode(code: string): string {
  const digits = code.replace(/\D/g, '');
  return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : code;
}

function explainClaimError(error: string, status: number, isKo: boolean): string {
  if (error === 'PAIRING_ALREADY_CLAIMED') {
    return isKo
      ? '이미 사용된 1회용 코드입니다. iPhone 기본 카메라로 QR을 찍어 Safari에서 연결됐다면, PC에서 새 QR을 만든 뒤 앱 안의 "카메라로 QR 스캔" 또는 6자리 숫자로 연결해 주세요.'
      : 'This 1-time code was already used (for example in Safari). Generate a new QR on desktop and scan inside this app or enter the 6-digit code.';
  }
  if (error === 'PAIRING_EXPIRED' || status === 410) {
    return isKo
      ? '유효시간(10분)이 만료된 코드입니다. PC에서 새 QR 코드를 생성해 주세요.'
      : 'This pairing code expired (10 min limit). Generate a fresh code on your other device.';
  }
  if (error === 'RATE_LIMITED' || status === 429) {
    return isKo
      ? '짧은 시간에 너무 많이 시도했습니다. 1분 후 다시 시도해 주세요.'
      : 'Too many attempts. Please wait a minute and try again.';
  }
  return isKo
    ? '올바르지 않은 코드입니다. PC 화면의 6자리 숫자(예: 482 913), pair_ 코드, 또는 연결 링크 전체를 입력해 주세요.'
    : 'Code not found. Enter the 6-digit number, pair_ code, or full pairing link.';
}

const primaryBtn =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-ink px-4 text-[13.5px] font-medium text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const secondaryBtn =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[13.5px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

export function AccountSyncDialog({ open, snapshot, mutate, busy, onClose }: AccountSyncDialogProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [siwePhase, setSiwePhase] = useState<'idle' | 'signing' | 'done' | 'error'>('idle');
  const [siweMsg, setSiweMsg] = useState<string | null>(null);
  const [pair, setPair] = useState<PairState>({ kind: 'idle' });
  const [claimCode, setClaimCode] = useState('');
  const [claimPhase, setClaimPhase] = useState<'idle' | 'claiming' | 'done' | 'error'>('idle');
  const [claimMsg, setClaimMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);

  const stopScanner = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScannerOpen(false);
  }, []);

  useEffect(() => {
    if (!open) stopScanner();
  }, [open, stopScanner]);

  useEffect(() => () => stopScanner(), [stopScanner]);

  const executeClaim = useCallback(
    async (rawInput: string) => {
      const code = rawInput.trim();
      if (!code) return;
      setClaimPhase('claiming');
      setClaimMsg(null);
      const res = await mapaeClient.claimPairingCode(code);
      if (!res.ok) {
        setClaimPhase('error');
        setClaimMsg(explainClaimError(res.error, res.status, isKo));
        return;
      }
      const fresh = res.data.workspace ?? (await mapaeClient.fetchWorkspace());
      if (fresh) {
        await mutate(async () => fresh);
      }
      setClaimCode('');
      setClaimPhase('done');
      setClaimMsg(
        isKo ? '다른 기기의 워크스페이스와 동기화되었습니다.' : 'Synced with your other device workspace.',
      );
    },
    [isKo, mutate],
  );

  useEffect(() => {
    if (!scannerOpen) return;
    let active = true;
    let timerId: number | null = null;
    setScannerError(null);

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError(
          isKo
            ? '이 브라우저에서는 앱 내 카메라 접근을 지원하지 않습니다. 위의 6자리 숫자 코드를 직접 입력해 주세요.'
            : 'In-app camera is unavailable in this browser. Enter the 6-digit code instead.',
        );
        setScannerOpen(false);
        return;
      }
      try {
        const [{ default: jsQR }, stream] = await Promise.all([
          import('jsqr'),
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          }),
        ]);
        if (!active) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => undefined);

        const scanFrame = () => {
          if (!active) return;
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (v && canvas && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            const w = Math.min(640, v.videoWidth);
            const h = Math.round((v.videoHeight / v.videoWidth) * w);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              const decoded = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
              const raw = decoded?.data?.trim();
              if (raw && (/pair_[a-f0-9]{24}/i.test(raw) || /^\d{6}$/.test(raw.replace(/[\s-]+/g, '')))) {
                active = false;
                stopScanner();
                setClaimCode(raw);
                void executeClaim(raw);
                return;
              }
            }
          }
          timerId = window.setTimeout(scanFrame, 240);
        };
        timerId = window.setTimeout(scanFrame, 240);
      } catch {
        if (!active) return;
        setScannerError(
          isKo
            ? '카메라 권한이 거부되었거나 카메라를 열 수 없습니다. PC 화면의 6자리 숫자 코드를 입력해 주세요.'
            : 'Camera permission denied or unavailable. Enter the 6-digit code shown on desktop.',
        );
        stopScanner();
      }
    }

    void start();
    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [scannerOpen, isKo, stopScanner, executeClaim]);

  useEffect(() => {
    const panel = dialogRef.current;
    if (!panel) return;
    if (open && !panel.open) {
      panel.showModal();
    } else if (!open && panel.open) {
      panel.close();
    }
  }, [open]);

  if (!open) return null;

  async function handleSiwe() {
    if (siwePhase === 'signing') return;
    setSiwePhase('signing');
    setSiweMsg(null);
    const wallets = await discoverWallets();
    const wallet = wallets[0];
    if (!wallet) {
      setSiwePhase('error');
      setSiweMsg(
        isKo
          ? '브라우저 지갑(MetaMask·Rabby 등)이 감지되지 않았습니다. 확장 프로그램을 설치하거나 지갑 앱 브라우저에서 열어주세요.'
          : t.v2.common.noWallet,
      );
      return;
    }
    const nonce = await mapaeClient.requestSiweNonce();
    if (!nonce.ok) {
      setSiwePhase('error');
      setSiweMsg(t.v2.sync.siweFailed);
      return;
    }
    try {
      const signed = await signWorkspaceSiweOnce({
        wallet,
        nonce: nonce.data.nonce,
        domain: nonce.data.domain,
        uri: nonce.data.uri,
        chainId: nonce.data.chainId,
        messageTemplate: nonce.data.messageTemplate,
      });
      const verified = await mapaeClient.verifySiwe({ ...signed, nonce: nonce.data.nonce });
      if (!verified.ok) {
        setSiwePhase('error');
        setSiweMsg(t.v2.sync.siweFailed);
        return;
      }
      if (verified.data.workspace) {
        await mutate(async () => verified.data.workspace!);
      }
      setSiwePhase('done');
      setSiweMsg(t.v2.sync.siweDone(shortHex(verified.data.address, 6, 4)));
    } catch {
      setSiwePhase('error');
      setSiweMsg(
        isKo
          ? '지갑 서명이 취소되었거나 실패했습니다. 다시 시도해 주세요.'
          : t.v2.sync.siweFailed,
      );
    }
  }

  async function handleGenerateQr() {
    if (pair.kind === 'loading') return;
    setPair({ kind: 'loading' });
    const res = await mapaeClient.createPairingCode();
    if (!res.ok) {
      setPair({ kind: 'error' });
      return;
    }
    const qr = await generateQrDataUrl(res.data.pairUrl).catch(() => null);
    setPair({
      kind: 'ready',
      code: res.data.code,
      shortCode: res.data.shortCode ?? null,
      pairUrl: res.data.pairUrl,
      expiresAt: res.data.expiresAt,
      qr,
    });
  }

  async function handleClaimCode() {
    if (claimPhase === 'claiming' || !claimCode.trim()) return;
    await executeClaim(claimCode);
  }

  async function handleRotateCredentials() {
    if (!confirmRotate) {
      setConfirmRotate(true);
      return;
    }
    setConfirmRotate(false);
    await mutate(
      (current) => mapaeClient.rotateOwnerCredentials(current),
      isKo ? '다른 모든 기기의 세션이 로그아웃되었습니다' : 'Signed out all other paired devices',
    );
  }

  async function handleResetWorkspace() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    const ok = await mutate(
      (current) => mapaeClient.resetWorkspace(current, 'clean'),
      isKo ? '테스트 기록을 모두 지우고 깨끗한 상태로 초기화했습니다' : 'Workspace reset to clean empty state',
    );
    if (ok) onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      data-testid="account-sync-dialog"
      aria-labelledby="account-sync-title"
      onCancel={(event) => {
        event.preventDefault();
        setConfirmReset(false);
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setConfirmReset(false);
          onClose();
        }
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-[20px] border border-line bg-card p-0 text-ink shadow-pop backdrop:bg-tip/50"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="account-sync-title" className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              {isKo ? '계정 · 기기 연결' : 'Account & Device Sync'}
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              {isKo
                ? '지갑 계정 바인딩, 모바일↔PC QR 연동, 테스트 데이터 초기화를 한곳에서 관리합니다.'
                : 'Bind your Web3 wallet account, pair mobile & desktop via QR, or reset test records.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmReset(false);
              onClose();
            }}
            aria-label={t.mandates.close}
            className="grid size-9 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-soft hover:text-ink"
          >
            <X size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* 1. Account & Web3 Wallet Binding */}
          <section className="space-y-3 rounded-[14px] border border-line bg-soft/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[14.5px] font-semibold text-ink">
                {isKo ? '1. 소유자 계정 및 Web3 지갑 연결' : '1. Owner Account & Web3 Wallet'}
              </h3>
              <StatusChip
                label={
                  snapshot.ownerWalletAddress
                    ? shortHex(snapshot.ownerWalletAddress, 6, 4)
                    : snapshot.walletSiweBound
                      ? isKo ? '지갑 인증됨' : 'Wallet verified'
                      : isKo ? '브라우저 세션' : 'Browser session'
                }
                tone={snapshot.ownerWalletAddress || snapshot.walletSiweBound ? 'money' : 'neutral'}
              />
            </div>
            <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-muted">{isKo ? '워크스페이스 ID' : 'Workspace ID'}</dt>
                <dd className="mt-0.5 flex items-center gap-1 font-mono text-ink">
                  <span className="truncate">{snapshot.workspaceId ?? '—'}</span>
                  {snapshot.workspaceId && <CopyButton text={snapshot.workspaceId} compact />}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted">{isKo ? '바인딩된 지갑 주소' : 'Bound wallet address'}</dt>
                <dd className="mt-0.5 font-mono text-ink">
                  {snapshot.ownerWalletAddress ? shortHex(snapshot.ownerWalletAddress, 8, 6) : isKo ? '미연결' : 'Not linked'}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                data-testid="account-siwe-btn"
                disabled={siwePhase === 'signing' || busy}
                onClick={() => void handleSiwe()}
                className={primaryBtn}
              >
                {siwePhase === 'signing' && <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
                {siwePhase === 'signing'
                  ? isKo ? '지갑 서명 대기 중…' : 'Waiting for signature…'
                  : snapshot.ownerWalletAddress
                    ? isKo ? '다른 지갑으로 다시 서명' : 'Switch bound wallet'
                    : isKo ? '지갑 1회 서명 로그인 (SIWE)' : '1-Time Wallet Sign-In (SIWE)'}
              </button>
            </div>
            <p className="text-[12.5px] leading-relaxed text-muted">
              {isKo
                ? '가스비 없는 1회 메시지 서명으로 내 계정을 지갑 주소에 연결합니다. PC·모바일 어느 브라우저에서도 같은 지갑으로 복원됩니다.'
                : 'Gasless 1-time signature binds this workspace to your wallet address so you can recover it on any device.'}
            </p>
            {siweMsg && (
              <p role="status" className={`text-[13px] font-medium ${siwePhase === 'done' ? 'text-money' : 'text-down'}`}>
                {siweMsg}
              </p>
            )}
          </section>

          {/* 2. Mobile <-> PC QR Pairing */}
          <section className="space-y-3 rounded-[14px] border border-line bg-soft/35 p-4" data-testid="account-qr-section">
            <div>
              <h3 className="text-[14.5px] font-semibold text-ink">
                {isKo ? '2. 모바일 ↔ PC 기기 연결 (QR)' : '2. Mobile ↔ Desktop Pairing (QR)'}
              </h3>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                {isKo
                  ? 'PC 콘솔에서 만든 QR을 휴대폰으로 스캔하면 지갑 앱 없이도 모바일에서 1탭 결제 승인과 회수가 가능합니다.'
                  : 'Scan this 1-time QR code on your phone to approve passes and revoke agents from mobile with 1 tap.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="account-generate-qr"
                disabled={pair.kind === 'loading'}
                onClick={() => void handleGenerateQr()}
                className={primaryBtn}
              >
                {pair.kind === 'loading' && <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
                {isKo ? '모바일 QR 코드 만들기' : 'Generate Mobile QR'}
              </button>
            </div>
            {pair.kind === 'error' && (
              <p role="status" className="text-[13px] text-down">{t.v2.sync.pairFailed}</p>
            )}
            {pair.kind === 'ready' && (
              <div className="flex flex-wrap items-start gap-3 rounded-[12px] border border-line bg-card p-3" data-testid="account-pair-qr-panel">
                {pair.qr && (
                  <img
                    src={pair.qr}
                    alt={t.v2.sync.qrAlt}
                    width={132}
                    height={132}
                    className="size-[132px] shrink-0 rounded-[8px] border border-line bg-white p-1"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  {pair.shortCode && (
                    <div className="rounded-[10px] border border-accent/30 bg-accent/[0.06] px-3 py-2">
                      <div className="text-[11.5px] font-medium text-muted">
                        {isKo ? 'iPhone 홈 화면 앱(PWA)용 6자리 숫자 코드 (10분 유효)' : '6-digit code for iOS PWA / mobile app (10 min)'}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <code
                          data-testid="account-pair-short-code"
                          className="tnum font-mono text-[22px] font-semibold tracking-[0.14em] text-ink"
                        >
                          {formatShortCode(pair.shortCode)}
                        </code>
                        <CopyButton text={pair.shortCode} compact />
                      </div>
                    </div>
                  )}
                  <div className="text-[12px] leading-relaxed text-muted">
                    {isKo
                      ? 'iPhone 기본 카메라로 QR을 찍으면 Safari로 열립니다. PWA 앱에 로그인하려면 PWA 안의 "카메라로 QR 스캔" 또는 위 6자리 숫자를 입력하세요.'
                      : 'iOS Camera opens QR links in Safari. To sign into your installed PWA, use "Scan QR in app" or enter the 6-digit code inside the PWA.'}
                  </div>
                  <div className="flex min-w-0 items-center gap-1 rounded-[8px] border border-line bg-soft/50 py-1 pl-2 pr-1">
                    <code className="min-w-0 flex-1 font-mono text-[11.5px] wrap-anywhere text-ink">
                      {pair.pairUrl}
                    </code>
                    <CopyButton text={pair.pairUrl} compact />
                  </div>
                </div>
              </div>
            )}

            <div className="border-t border-line pt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="account-claim-code" className="block text-[12.5px] font-medium text-ink-2">
                  {isKo ? '이 기기를 PC 워크스페이스에 연결 (PWA 권장)' : 'Link this device to a desktop workspace'}
                </label>
                <button
                  type="button"
                  data-testid="account-scan-qr-btn"
                  disabled={claimPhase === 'claiming' || busy}
                  onClick={() => {
                    if (scannerOpen) {
                      stopScanner();
                    } else {
                      setScannerError(null);
                      setClaimMsg(null);
                      setScannerOpen(true);
                    }
                  }}
                  className={secondaryBtn}
                >
                  <Camera size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    {scannerOpen
                      ? isKo ? '카메라 닫기' : 'Close camera'
                      : isKo ? '앱 내 카메라로 QR 스캔' : 'Scan QR in app'}
                  </span>
                </button>
              </div>

              {scannerOpen && (
                <div className="overflow-hidden rounded-[12px] border border-line bg-black/95 p-2" data-testid="inapp-qr-scanner">
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[8px] bg-black">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="h-full w-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-6 rounded-[12px] border-2 border-white/75 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]"
                    />
                  </div>
                  <canvas ref={canvasRef} className="hidden" />
                  <p className="mt-2 text-center text-[12px] text-white/80">
                    {isKo
                      ? 'PC 화면의 QR 코드를 사각형 안에 비추면 PWA 앱 안에서 바로 로그인됩니다.'
                      : 'Point at the desktop QR code — signs in directly inside this app without opening Safari.'}
                  </p>
                </div>
              )}

              {scannerError && (
                <p role="status" className="text-[12.5px] text-down">
                  {scannerError}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <input
                  id="account-claim-code"
                  value={claimCode}
                  onChange={(e) => setClaimCode(e.target.value)}
                  placeholder={isKo ? '6자리 숫자 (예: 482 913) 또는 pair_ 코드 / 링크' : '6-digit code (e.g. 482 913) or pair_ link'}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="h-10 min-w-0 flex-1 rounded-[10px] border border-line-strong bg-card px-3 font-mono text-[13.5px] text-ink focus-visible:outline-2 focus-visible:outline-accent"
                />
                <button
                  type="button"
                  data-testid="account-claim-submit"
                  disabled={claimPhase === 'claiming' || !claimCode.trim() || busy}
                  onClick={() => void handleClaimCode()}
                  className={secondaryBtn}
                >
                  {claimPhase === 'claiming' && <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />}
                  {isKo ? '기기 연결' : 'Link device'}
                </button>
              </div>
              {claimMsg && (
                <p role="status" className={`text-[13px] leading-relaxed ${claimPhase === 'done' ? 'text-money' : 'text-down'}`}>
                  {claimMsg}
                </p>
              )}
            </div>
            <div className="border-t border-line pt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium text-ink-2">
                  {isKo ? '보안 · 연결된 다른 기기 해제' : 'Security · Sign out other devices'}
                </div>
                <p className="mt-0.5 text-[12px] text-muted">
                  {isKo
                    ? '분실한 휴대폰이나 공용 PC의 브라우저 세션을 즉시 무효화하고 현재 기기만 유지합니다(기존 OAuth·활성 결제 패스는 결제 패스 탭에서 개별 철회).'
                    : 'Rotate owner cookies to sign out lost phones or shared browsers while keeping this device signed in (revoke active passes individually in Payment Passes).'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {confirmRotate && (
                  <button type="button" onClick={() => setConfirmRotate(false)} className={secondaryBtn}>
                    {t.mandates.cancel}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="account-rotate-credentials"
                  disabled={busy}
                  onClick={() => void handleRotateCredentials()}
                  className={confirmRotate ? 'inline-flex h-10 items-center justify-center rounded-[10px] bg-down px-3.5 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50' : secondaryBtn}
                >
                  {confirmRotate
                    ? isKo ? '정말 모두 로그아웃' : 'Confirm sign out all'
                    : isKo ? '다른 기기 로그아웃' : 'Sign out others'}
                </button>
              </div>
            </div>
          </section>

          {/* 3. Workspace Data Reset (Sandbox) */}
          {snapshot.env === 'Sandbox' && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-card p-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-[14.5px] font-semibold text-ink">
                  {isKo ? '3. 내 테스트 기록 초기화' : '3. Reset Workspace Data'}
                </h3>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
                  {isKo
                    ? '이전에 테스트한 패스·결제 내역·연결 기록을 지우고 깨끗한 빈 워크스페이스로 되돌립니다(로그인 세션과 지갑 바인딩은 유지됩니다).'
                    : 'Clear previous test passes, receipts, and call logs to start fresh (login session and SIWE wallet binding are preserved).'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {confirmReset && (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className={secondaryBtn}
                  >
                    {t.mandates.cancel}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="account-reset-workspace"
                  disabled={busy}
                  onClick={() => void handleResetWorkspace()}
                  className={`inline-flex h-10 items-center justify-center rounded-[10px] px-3.5 text-[13.5px] font-medium transition-colors disabled:opacity-50 ${
                    confirmReset
                      ? 'bg-down text-white hover:opacity-90'
                      : 'border border-down/35 bg-down/[0.06] text-down hover:bg-down/[0.12]'
                  }`}
                >
                  {confirmReset
                    ? isKo ? '정말 전체 초기화' : 'Confirm full reset'
                    : isKo ? '테스트 기록 초기화' : 'Reset workspace'}
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
