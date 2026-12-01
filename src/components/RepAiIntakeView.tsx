import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  Mic,
  Minus,
  Paperclip,
  Plus,
  Send,
  ShoppingCart,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  WifiOff,
  X
} from 'lucide-react';
import {
  CurrencyCode,
  CustomerAccount,
  OrderDeskAttachmentInput,
  OrderDeskParseResponse,
  ProductItem,
  UomType
} from '../types';
import { formatCurrency } from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';
import {
  compressImageFileToWebp,
  inferMimeTypeFromFile,
  isSupportedAudioFile,
  isSupportedImageFile,
  isSupportedPdfFile,
  isSupportedTextFile
} from '../lib/webp-media';
import { FolderImportResult } from '../lib/folder-import';
import { FolderImportModal } from './shared/FolderImportModal';
import { rasterizePdfToWebpPages } from '../lib/pdf-rasterizer';
import { useOnlineStatus } from '../hooks/useConnectivityAndIme';

export interface ParsedGemmaLine {
  id: string;
  rawPhrase: string;
  normalizedTerm?: string;
  requestedQty: number;
  requestedUom: UomType;
  status: 'AMBIGUOUS_NEEDS_SELECTION' | 'RESOLVED_BY_ALIAS' | 'VERIFIED_HIGH_CONFIDENCE';
  selectedSku: string | null;
  candidates: ProductItem[];
}

interface MediaAttachment extends OrderDeskAttachmentInput {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
  durationSec?: number;
  sourceKind: 'CAMERA' | 'IMAGE' | 'PDF' | 'VOICE_RECORDING' | 'AUDIO_FILE' | 'TEXT_FILE';
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  text: string;
  attachments?: MediaAttachment[];
  modelUsed?: string;
  transcript?: string;
  matchedCount?: number;
  unmatchedPhrases?: string[];
  errorMessage?: string;
}

interface RepAiIntakeViewProps {
  activeCustomer?: CustomerAccount;
  organizationName?: string;
  organizationProductCount?: number;
  aiConfigured?: boolean;
  currency: CurrencyCode;
  offlineMode: boolean;
  rawOrderInput: string;
  onChangeRawOrderInput: (val: string) => void;
  gemmaLines: ParsedGemmaLine[];
  onUpdateGemmaLines: React.Dispatch<React.SetStateAction<ParsedGemmaLine[]>>;
  skuAliases: Record<string, string>;
  busyAction: string | null;
  onRunGemmaParser: (
    payload?: string | { rawText?: string; attachments?: OrderDeskAttachmentInput[] }
  ) => Promise<OrderDeskParseResponse | null>;
  onSelectDisambiguatedSku: (line: ParsedGemmaLine, chosenProd: ProductItem) => Promise<void>;
  onDeleteAlias: (aliasKey: string) => Promise<void>;
  onPushVerifiedToCart: () => void;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Unable to read media blob.'));
    reader.readAsDataURL(blob);
  });
}

function formatDurationClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function RepAiIntakeView({
  activeCustomer,
  organizationName = 'Organization Workspace',
  organizationProductCount = 0,
  aiConfigured,
  currency,
  offlineMode,
  rawOrderInput,
  onChangeRawOrderInput,
  gemmaLines,
  onUpdateGemmaLines,
  skuAliases,
  busyAction,
  onRunGemmaParser,
  onSelectDisambiguatedSku,
  onDeleteAlias,
  onPushVerifiedToCart
}: RepAiIntakeViewProps) {
  const browserOnline = useOnlineStatus();
  const isOffline = offlineMode || !browserOnline;

  const [stagedAttachments, setStagedAttachments] = useState<MediaAttachment[]>([]);
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([]);
  const [processingMediaLabel, setProcessingMediaLabel] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState<boolean>(false);

  // Live microphone recording state
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveSpeechPreview, setLiveSpeechPreview] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordingStartMsRef = useRef<number>(0);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const isParsing = busyAction === 'gemma-parse';

  useEffect(() => {
    if (!isRecordingVoice) return;
    const timer = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - recordingStartMsRef.current) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [isRecordingVoice]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatTurns]);

  useEffect(() => {
    return () => {
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const verifiedCount = useMemo(
    () => gemmaLines.filter((l) => Boolean(l.selectedSku || l.candidates[0]?.sku)).length,
    [gemmaLines]
  );

  const ambiguousCount = useMemo(
    () => gemmaLines.filter((l) => l.status === 'AMBIGUOUS_NEEDS_SELECTION' && !l.selectedSku).length,
    [gemmaLines]
  );

  const customerAliasEntries = useMemo(() => {
    if (!activeCustomer) return [];
    const prefix = `${activeCustomer.id}::`;
    return Object.entries(skuAliases || {}).filter(([k]) => k.startsWith(prefix));
  }, [skuAliases, activeCustomer]);

  async function processUploadedFiles(fileList: FileList | File[] | null, fromCamera = false) {
    if (!fileList || fileList.length === 0) return;
    if (isOffline) {
      setCaptureError(
        'Offline mode: image, PDF, and audio uploads require an active internet connection.'
      );
      return;
    }

    setCaptureError(null);
    const nextAttachments: MediaAttachment[] = [];

    try {
      for (const file of Array.from(fileList)) {
        const isImage = isSupportedImageFile(file);
        const isPdf = isSupportedPdfFile(file);
        const isAudio = isSupportedAudioFile(file);
        const isText = isSupportedTextFile(file);

        if (isImage) {
          setProcessingMediaLabel(
            fromCamera ? 'Optimizing captured order photo...' : `Compressing ${file.name}...`
          );
          const webp = await compressImageFileToWebp(file, {
            maxDimension: 1400,
            quality: 0.84,
            maxBytes: 900_000
          });
          nextAttachments.push({
            id: `att_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name || 'order-photo.webp',
            mimeType: 'image/webp',
            dataUrl: webp.dataUrl,
            previewUrl: webp.dataUrl,
            sizeBytes: webp.byteLength,
            sourceKind: fromCamera ? 'CAMERA' : 'IMAGE'
          });
        } else if (isPdf) {
          setProcessingMediaLabel(`Rendering PDF pages from ${file.name}...`);
          const raster = await rasterizePdfToWebpPages(file, {
            maxPages: 4,
            maxDimension: 1400,
            quality: 0.84,
            onPageProgress: (cur, tot) =>
              setProcessingMediaLabel(`Rendering PDF page ${cur} of ${tot}...`)
          });
          for (const page of raster.pages) {
            nextAttachments.push({
              id: `att_pdf_${Date.now()}_p${page.pageNumber}_${Math.random()
                .toString(36)
                .slice(2, 5)}`,
              name: `${file.name} (Page ${page.pageNumber}/${raster.totalPages})`,
              mimeType: 'image/webp',
              dataUrl: page.dataUrl,
              previewUrl: page.dataUrl,
              sizeBytes: page.byteLength,
              sourceKind: 'PDF'
            });
          }
        } else if (isAudio) {
          if (file.size > 12 * 1024 * 1024) {
            setCaptureError(`${file.name} exceeds 12MB audio upload limit.`);
            continue;
          }
          setProcessingMediaLabel(`Preparing audio recording ${file.name}...`);
          const dataUrl = await readBlobAsDataUrl(file);
          nextAttachments.push({
            id: `att_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: inferMimeTypeFromFile(file),
            dataUrl,
            previewUrl: dataUrl,
            sizeBytes: file.size,
            sourceKind: 'AUDIO_FILE'
          });
        } else if (isText) {
          const textContent = (await file.text()).slice(0, 8000);
          nextAttachments.push({
            id: `att_txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: 'text/plain',
            textContent,
            sizeBytes: file.size,
            sourceKind: 'TEXT_FILE'
          });
        } else {
          setCaptureError(
            `Unsupported file format (${file.name}). Upload an image photo, PDF, audio clip, or TXT/CSV file.`
          );
        }
      }

      if (nextAttachments.length > 0) {
        setStagedAttachments((prev) => [...prev, ...nextAttachments].slice(0, 8));
      }
    } catch (err) {
      console.error('Attachment preparation failed:', err);
      setCaptureError(
        err instanceof Error ? err.message : 'Unable to process selected media file.'
      );
    } finally {
      setProcessingMediaLabel(null);
    }
  }

  async function startVoiceRecording() {
    setCaptureError(null);
    setLiveSpeechPreview('');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCaptureError(
        'Microphone recording is not available in this browser context. Use HTTPS or grant Android Mic permission.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const candidateMimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg'
      ];
      const supportedMime =
        typeof MediaRecorder !== 'undefined'
          ? candidateMimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordingStartMsRef.current = Date.now();
      setRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - recordingStartMsRef.current) / 1000)
        );
        const blobMime = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: blobMime });

        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        setIsRecordingVoice(false);

        if (blob.size < 256) return;

        try {
          const dataUrl = await readBlobAsDataUrl(blob);
          const ext = blobMime.includes('mp4')
            ? 'm4a'
            : blobMime.includes('ogg')
            ? 'ogg'
            : 'webm';
          const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
          const voiceAttachment: MediaAttachment = {
            id: `att_voice_${Date.now()}`,
            name: `Voice_Order_${stamp}.${ext}`,
            mimeType: blobMime.split(';')[0] || 'audio/webm',
            dataUrl,
            previewUrl: dataUrl,
            sizeBytes: blob.size,
            durationSec: elapsedSec,
            sourceKind: 'VOICE_RECORDING'
          };
          setStagedAttachments((prev) => [...prev, voiceAttachment].slice(0, 8));
        } catch (err) {
          console.error(err);
          setCaptureError('Recorded audio could not be encoded for upload.');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecordingVoice(true);

      // Start live SpeechRecognition captioning alongside audio recording when supported
      const win = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      };
      const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          rec.onresult = (event) => {
            const segments: string[] = [];
            for (let i = 0; i < event.results.length; i++) {
              const alt = event.results[i]?.[0];
              if (alt?.transcript) segments.push(alt.transcript.trim());
            }
            const joined = segments.join(' ').trim();
            if (joined) {
              setLiveSpeechPreview(joined);
              if (!rawOrderInput.trim()) {
                onChangeRawOrderInput(joined);
              }
            }
          };
          rec.onerror = () => {
            // Audio capture via MediaRecorder continues regardless
          };
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // Audio capture via MediaRecorder continues
        }
      }
    } catch (err) {
      console.error('Microphone permission/init error:', err);
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      setIsRecordingVoice(false);
      setCaptureError(
        'Microphone access was denied or unavailable. Enable Microphone permission to record voice orders.'
      );
    }
  }

  function stopVoiceRecording() {
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        setIsRecordingVoice(false);
      }
    } else {
      setIsRecordingVoice(false);
    }

    if (liveSpeechPreview.trim() && !rawOrderInput.trim()) {
      onChangeRawOrderInput(liveSpeechPreview.trim());
    }
  }

  async function handleSendMessage(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (isParsing || isRecordingVoice) return;

    const cleanText = rawOrderInput.trim();
    const attachmentsToSend = [...stagedAttachments];
    if (!cleanText && attachmentsToSend.length === 0) {
      setCaptureError('Type an order note, record your voice, or attach an order image/PDF first.');
      return;
    }

    setCaptureError(null);
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const userTurn: ChatTurn = {
      id: `turn_u_${Date.now()}`,
      role: 'user',
      timestamp: nowTime,
      text: cleanText,
      attachments: attachmentsToSend
    };
    setChatTurns((prev) => [...prev, userTurn]);

    const payloadAttachments: OrderDeskAttachmentInput[] = attachmentsToSend.map((att) => ({
      id: att.id,
      name: att.name,
      mimeType: att.mimeType,
      dataUrl: att.dataUrl,
      textContent: att.textContent,
      sizeBytes: att.sizeBytes,
      durationSec: att.durationSec,
      sourceKind: att.sourceKind
    }));

    const result = await onRunGemmaParser({
      rawText: cleanText,
      attachments: payloadAttachments
    });

    if (!result || result.status === 'error') {
      const errorTurn: ChatTurn = {
        id: `turn_a_err_${Date.now()}`,
        role: 'assistant',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        text: '',
        errorMessage:
          result?.message ||
          'Unable to parse the order right now. Verify your connection or AI configuration.'
      };
      setChatTurns((prev) => [...prev, errorTurn]);
      return;
    }

    const matchedCount = Array.isArray(result.parsedItems) ? result.parsedItems.length : 0;
    const unmatched = Array.isArray(result.unmatchedPhrases) ? result.unmatchedPhrases : [];

    const assistantTurn: ChatTurn = {
      id: `turn_a_${Date.now()}`,
      role: 'assistant',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      text:
        matchedCount > 0
          ? `Matched ${matchedCount} line item${matchedCount === 1 ? '' : 's'} exclusively against ${organizationName}'s inventory (${
              result.orgScoped?.catalogCount ?? organizationProductCount
            } active SKUs).`
          : `Checked ${organizationName}'s catalog (${
              result.orgScoped?.catalogCount ?? organizationProductCount
            } SKUs), but no catalog items matched this request.`,
      modelUsed: result.modelUsed,
      transcript: result.transcript,
      matchedCount,
      unmatchedPhrases: unmatched
    };

    setChatTurns((prev) => [...prev, assistantTurn]);
    onChangeRawOrderInput('');
    setStagedAttachments([]);
    setLiveSpeechPreview('');
  }

  function handleAdjustLineQty(lineId: string, delta: number) {
    onUpdateGemmaLines((prev) =>
      prev.map((l) =>
        l.id === lineId ? { ...l, requestedQty: Math.max(1, l.requestedQty + delta) } : l
      )
    );
  }

  function handleToggleLineUom(lineId: string) {
    onUpdateGemmaLines((prev) =>
      prev.map((l) =>
        l.id === lineId
          ? { ...l, requestedUom: l.requestedUom === 'CASE' ? 'UNIT' : 'CASE' }
          : l
      )
    );
  }

  function handleRemoveParsedLine(lineId: string) {
    onUpdateGemmaLines((prev) => prev.filter((l) => l.id !== lineId));
  }

  function resolveCandidateProduct(line: ParsedGemmaLine): ProductItem | undefined {
    if (line.selectedSku) {
      return line.candidates.find((c) => c.sku === line.selectedSku) || line.candidates[0];
    }
    return line.candidates[0];
  }

  return (
    <div className="space-y-4">
      {/* Hidden native inputs for Camera & Multi-format File Upload */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void processUploadedFiles(e.target.files, true);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,application/pdf,audio/*,.txt,.csv,.ogg,.m4a,.mp3,.wav,.webm"
        className="hidden"
        onChange={(e) => {
          void processUploadedFiles(e.target.files, false);
          e.target.value = '';
        }}
      />

      {/* TOP-ATTACHED MULTIMODAL ORDER DESK CHAT PANEL */}
      <section
        id="order-desk-top-composer"
        className="rounded-3xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        {/* Top Context & Org Isolation Header Bar */}
        <div className="bg-[#0f1b24] text-white px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Order Desk Chat
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[11px] font-medium text-emerald-200">
                  <Lock className="w-3 h-3" />
                  <span className="truncate max-w-[160px]">{organizationName}</span>
                  <span>• {organizationProductCount} SKUs</span>
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5 truncate">
                Ordering for:{' '}
                <span className="font-semibold text-white">
                  {activeCustomer?.name || 'Select a customer account'}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isOffline ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 px-2.5 py-1 text-[11px] font-medium text-amber-200">
                  <WifiOff className="w-3 h-3" />
                  Offline (Text Only)
                </span>
              ) : aiConfigured ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-1 text-[11px] font-medium text-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Voice + Vision AI Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-700/80 border border-slate-500/40 px-2.5 py-1 text-[11px] font-medium text-slate-200">
                  Local Catalog Matcher
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Connectivity / Key Notice when limited */}
        {(isOffline || aiConfigured === false) && (
          <div
            className={`px-4 py-2 text-xs border-b flex items-start gap-2 ${
              isOffline
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            {isOffline ? (
              <>
                <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Offline mode: file/image/PDF uploads are paused until connectivity is restored.
                  Typed notes still match your organization&apos;s local catalog.
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Typed notes &amp; live mic dictation match your catalog immediately. Handwritten
                  photo OCR &amp; uploaded audio transcription activate automatically when{' '}
                  <code className="font-mono text-[11px] bg-slate-200/70 px-1 rounded">
                    GEMINI_API_KEY
                  </code>{' '}
                  is configured on the server.
                </span>
              </>
            )}
          </div>
        )}

        {/* Chat Conversation Stream */}
        <div
          ref={chatScrollRef}
          className="px-4 py-3 sm:px-5 bg-[#f8faf8] border-b border-slate-200 max-h-64 overflow-y-auto space-y-3"
        >
          {chatTurns.length === 0 ? (
            <div className="py-3 text-center sm:text-left">
              <p className="text-xs font-medium text-slate-700">
                Send a message, tap the mic to speak an order, snap a scribbled paper list, or attach a PDF / voice clip.
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Every request stays isolated inside {organizationName}&apos;s catalog and customer aliases.
              </p>
            </div>
          ) : (
            chatTurns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col ${
                  turn.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                    turn.role === 'user'
                      ? 'bg-[#0f1b24] text-white rounded-br-sm'
                      : turn.errorMessage
                      ? 'bg-rose-50 border border-rose-200 text-rose-900 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wider ${
                        turn.role === 'user'
                          ? 'text-emerald-300'
                          : turn.errorMessage
                          ? 'text-rose-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {turn.role === 'user'
                        ? 'You (Sales Rep)'
                        : turn.errorMessage
                        ? 'Order Desk Notice'
                        : `Order Desk${turn.modelUsed ? ` • ${turn.modelUsed}` : ''}`}
                    </span>
                    <span
                      className={`text-[10px] font-mono ${
                        turn.role === 'user' ? 'text-slate-400' : 'text-slate-400'
                      }`}
                    >
                      {turn.timestamp}
                    </span>
                  </div>

                  {turn.attachments && turn.attachments.length > 0 && (
                    <div className="space-y-2 mb-2">
                      {turn.attachments.map((att) => (
                        <div
                          key={att.id}
                          className="rounded-xl bg-slate-800/80 border border-slate-700 p-2 text-xs text-slate-100"
                        >
                          {att.mimeType.startsWith('image/') && att.previewUrl ? (
                            <div className="flex items-center gap-2.5">
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                className="w-14 h-14 object-cover rounded-lg border border-slate-600 shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="font-medium truncate">{att.name}</p>
                                <p className="text-[11px] text-slate-400">
                                  {(att.sizeBytes / 1024).toFixed(0)} KB WebP
                                </p>
                              </div>
                            </div>
                          ) : att.mimeType.startsWith('audio/') && att.previewUrl ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="inline-flex items-center gap-1.5 font-medium truncate">
                                  <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  {att.name}
                                </span>
                                {att.durationSec ? (
                                  <span className="font-mono text-emerald-300">
                                    {formatDurationClock(att.durationSec)}
                                  </span>
                                ) : null}
                              </div>
                              <audio
                                controls
                                src={att.previewUrl}
                                className="w-full h-8"
                              />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                              <span className="truncate">{att.name}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {turn.errorMessage ? (
                    <p className="text-xs leading-relaxed">{turn.errorMessage}</p>
                  ) : (
                    turn.text && <p className="text-xs sm:text-sm leading-relaxed">{turn.text}</p>
                  )}

                  {turn.transcript && turn.role === 'assistant' && (
                    <p className="mt-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 italic">
                      Read from capture: &ldquo;{turn.transcript}&rdquo;
                    </p>
                  )}

                  {turn.unmatchedPhrases && turn.unmatchedPhrases.length > 0 && (
                    <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                      Not in {organizationName} catalog: {turn.unmatchedPhrases.join(', ')}
                    </p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Attached Chat Composer (Top Section) */}
        <form onSubmit={handleSendMessage} className="p-3.5 sm:p-4 bg-white space-y-3">
          {/* Staged Attachments Preview Strip */}
          {stagedAttachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {stagedAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 max-w-full"
                >
                  {att.mimeType.startsWith('image/') && att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-8 h-8 rounded object-cover border border-slate-200 shrink-0"
                    />
                  ) : att.mimeType.startsWith('audio/') ? (
                    <Volume2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-slate-600 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium truncate max-w-[140px]">{att.name}</p>
                    <p className="text-[10px] text-slate-500">
                      {att.durationSec
                        ? formatDurationClock(att.durationSec)
                        : `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setStagedAttachments((prev) => prev.filter((x) => x.id !== att.id))
                    }
                    className="p-1 rounded-full hover:bg-slate-200 text-slate-500"
                    aria-label={`Remove ${att.name}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Live Voice Recording Banner */}
          {isRecordingVoice && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-ping shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-rose-900">
                    Recording Voice Order • {formatDurationClock(recordingSeconds)}
                  </p>
                  <p className="text-[11px] text-rose-700 truncate">
                    {liveSpeechPreview || 'Speak quantities and item names clearly...'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={stopVoiceRecording}
                className="inline-flex items-center gap-1.5 min-h-[38px] rounded-xl bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Recording
              </button>
            </div>
          )}

          {processingMediaLabel && (
            <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{processingMediaLabel}</span>
            </div>
          )}

          {captureError && (
            <div className="flex items-start justify-between gap-2 text-xs text-rose-900 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{captureError}</span>
              </div>
              <button
                type="button"
                onClick={() => setCaptureError(null)}
                className="text-rose-500 hover:text-rose-800 p-0.5"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Composer Textarea */}
          <div className="relative">
            <textarea
              id="order-desk-chat-input"
              rows={2}
              value={rawOrderInput}
              onChange={(e) => onChangeRawOrderInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              placeholder="Type an order note, tap the mic to talk, or snap/upload an order photo or PDF..."
              className="w-full rounded-2xl border border-slate-300 bg-slate-50 focus:bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 resize-none min-h-[58px]"
            />
          </div>

          {/* Composer Toolbar: Live Voice + Camera Photo + Upload Files + Send */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (isRecordingVoice) {
                    stopVoiceRecording();
                  } else {
                    void startVoiceRecording();
                  }
                }}
                disabled={isParsing}
                className={`inline-flex items-center gap-1.5 min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold border transition-colors ${
                  isRecordingVoice
                    ? 'bg-rose-600 text-white border-rose-700'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {isRecordingVoice ? (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    Stop Mic
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4 text-emerald-700" />
                    Voice
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={isOffline || isParsing || Boolean(processingMediaLabel)}
                title={
                  isOffline
                    ? 'Reconnect to internet to analyze handwritten order photos'
                    : 'Snap a photo of a handwritten order'
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Camera className="w-4 h-4 text-slate-700" />
                Photo
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isOffline || isParsing || Boolean(processingMediaLabel)}
                title={
                  isOffline
                    ? 'Reconnect to internet to upload images, PDFs, or voice notes'
                    : 'Upload images, PDFs, or audio recordings'
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Paperclip className="w-4 h-4 text-slate-700" />
                Upload File
              </button>

              <button
                type="button"
                onClick={() => setIsFolderPickerOpen(true)}
                disabled={isOffline || isParsing || Boolean(processingMediaLabel)}
                title={
                  isOffline
                    ? 'Reconnect to internet to parse folder media'
                    : 'Import an entire folder from your device or Google Drive'
                }
                className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <FolderOpen className="w-4 h-4 text-slate-700" />
                Folder
              </button>
            </div>

            <button
              type="submit"
              disabled={
                isParsing ||
                isRecordingVoice ||
                Boolean(processingMediaLabel) ||
                (!rawOrderInput.trim() && stagedAttachments.length === 0)
              }
              className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white px-4 py-2 text-xs sm:text-sm font-semibold shadow-xs disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isParsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Matching Catalog...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Configure Order
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* PARSED ORGANIZATION CATALOG LINES + CART STAGING */}
      {gemmaLines.length > 0 && (
        <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                Configured Order Lines ({gemmaLines.length})
              </h3>
              <p className="text-xs text-slate-500">
                {verifiedCount} matched •{' '}
                {ambiguousCount > 0
                  ? `${ambiguousCount} need SKU confirmation`
                  : `Scoped to ${organizationName}`}
              </p>
            </div>
            <button
              type="button"
              onClick={onPushVerifiedToCart}
              disabled={verifiedCount === 0}
              className="inline-flex items-center gap-2 min-h-[44px] rounded-xl bg-[#0f1b24] hover:bg-slate-800 text-white px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-40"
            >
              <ShoppingCart className="w-4 h-4 text-emerald-400" />
              Add {verifiedCount} Item{verifiedCount === 1 ? '' : 's'} to Cart
            </button>
          </div>

          <div className="space-y-3">
            {gemmaLines.map((line) => {
              const selectedProd = resolveCandidateProduct(line);
              const isAmbiguous =
                line.status === 'AMBIGUOUS_NEEDS_SELECTION' && !line.selectedSku;
              const unitPrice = selectedProd
                ? line.requestedUom === 'CASE'
                  ? selectedProd.casePriceTtd
                  : selectedProd.unitPriceTtd
                : 0;
              const lineSubtotal = unitPrice * line.requestedQty;

              return (
                <div
                  key={line.id}
                  className={`rounded-2xl border p-3.5 transition-colors ${
                    isAmbiguous
                      ? 'border-amber-300 bg-amber-50/50'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isAmbiguous ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                            <AlertTriangle className="w-3 h-3" />
                            Pick SKU
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                            <CheckCircle2 className="w-3 h-3" />
                            {line.status === 'RESOLVED_BY_ALIAS' ? 'Saved Alias' : 'Verified SKU'}
                          </span>
                        )}
                        <span className="text-[11px] font-mono text-slate-500 truncate">
                          &ldquo;{line.rawPhrase}&rdquo;
                        </span>
                      </div>

                      {selectedProd && !isAmbiguous && (
                        <div className="mt-2 flex items-center gap-2.5">
                          <img
                            src={resolveMediaUrl(selectedProd.image)}
                            alt={selectedProd.title}
                            className="w-11 h-11 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                              {selectedProd.title}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {selectedProd.sku} • {formatCurrency(unitPrice, currency)} /{' '}
                              {line.requestedUom.toLowerCase()}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveParsedLine(line.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Quantity & UOM Controls */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200/80">
                    <div className="flex items-center gap-2">
                      <div className="inline-flex items-center rounded-xl border border-slate-300 bg-white">
                        <button
                          type="button"
                          onClick={() => handleAdjustLineQty(line.id, -1)}
                          className="p-2 text-slate-700 hover:bg-slate-100 rounded-l-xl"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-3 text-xs font-mono font-semibold text-slate-900">
                          {line.requestedQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAdjustLineQty(line.id, 1)}
                          className="p-2 text-slate-700 hover:bg-slate-100 rounded-r-xl"
                          aria-label="Increase quantity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleLineUom(line.id)}
                        className="min-h-[34px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        {line.requestedUom}
                      </button>
                    </div>

                    {selectedProd && !isAmbiguous && (
                      <span className="text-xs font-mono font-semibold text-slate-900">
                        {formatCurrency(lineSubtotal, currency)}
                      </span>
                    )}
                  </div>

                  {/* Candidate SKU Chips for Disambiguation */}
                  {line.candidates.length > 1 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2">
                      {line.candidates.map((cand) => {
                        const isPicked = line.selectedSku === cand.sku;
                        return (
                          <button
                            key={cand.sku}
                            type="button"
                            onClick={() => void onSelectDisambiguatedSku(line, cand)}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                              isPicked
                                ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                                : 'border-slate-200 bg-white hover:border-emerald-500'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={resolveMediaUrl(cand.image)}
                                alt={cand.title}
                                className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold truncate">{cand.title}</p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {cand.sku} • On-hand {cand.onHandStockUnits ?? 0} • Whse{' '}
                                  {cand.warehouseStockUnits ?? 0}
                                </p>
                              </div>
                            </div>
                            <span className="text-xs font-semibold text-emerald-800 shrink-0">
                              {isPicked ? 'Selected' : 'Select'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Customer Learned Aliases (Compact Footer Card when Present) */}
      {customerAliasEntries.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs space-y-2">
          <p className="font-semibold text-slate-700">
            Saved SKU Shortcuts for {activeCustomer?.name}
          </p>
          <div className="flex flex-wrap gap-2">
            {customerAliasEntries.map(([aliasKey, resolvedSku]) => {
              const rawTerm = aliasKey.split('::')[1] || aliasKey;
              return (
                <span
                  key={aliasKey}
                  className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-1 text-[11px]"
                >
                  <span className="text-slate-600">&ldquo;{rawTerm}&rdquo;</span>
                  <span className="text-slate-400">&rarr;</span>
                  <span className="font-mono font-semibold text-emerald-800">{resolvedSku}</span>
                  <button
                    type="button"
                    onClick={() => void onDeleteAlias(aliasKey)}
                    className="text-slate-400 hover:text-rose-600"
                    aria-label={`Delete alias ${rawTerm}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
          </div>
        </section>
      )}
      <FolderImportModal
        isOpen={isFolderPickerOpen}
        title="Import Order Folder"
        subtitle="Select a device or Google Drive folder of handwritten order photos, PDFs, or audio notes."
        acceptKinds={['image', 'pdf', 'audio', 'text']}
        maxFiles={8}
        offlineMode={offlineMode}
        onClose={() => setIsFolderPickerOpen(false)}
        onImported={(res: FolderImportResult) => {
          void processUploadedFiles(res.files, false);
        }}
      />
    </div>
  );
}
