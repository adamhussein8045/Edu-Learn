import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { jsPDF } from 'jspdf';
import {
  Circle,
  Download,
  Eraser,
  Mic,
  MicOff,
  MonitorUp,
  Pen,
  Plus,
  Redo2,
  Save,
  Send,
  Square,
  Trash2,
  Type,
  Undo2,
  Video,
  VideoOff,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch, getFriendlyClientError } from '../../lib/api';
import { EmptyState, ErrorBanner } from '../../components/common/States';

// ==========================================
// EDU WHITEBOARD ENGINE
// ==========================================
type DrawTool = 'pen' | 'rect' | 'circle' | 'text' | 'eraser';

interface DrawElement {
  id: string;
  tool: DrawTool;
  color: string;
  size: number;
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
}

interface WhiteboardPageData {
  id: string;
  elements: DrawElement[];
}

export function WhiteboardPage({ embeddedMeetingId }: { embeddedMeetingId?: string }) {
  const { user, lang, t, notify, sendWsEvent, addWsListener } = useApp();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [title, setTitle] = useState(lang === 'ar' ? 'سبورة تعليمية جديدة' : 'New Educational Whiteboard');
  const [savedBoards, setSavedBoards] = useState<Array<{ id: string; title: string; updated_at: string }>>([]);

  const [pages, setPages] = useState<WhiteboardPageData[]>([{ id: 'page-1', elements: [] }]);
  const [pageIdx, setPageIdx] = useState(0);
  const [redoStack, setRedoStack] = useState<DrawElement[]>([]);

  const [tool, setTool] = useState<DrawTool>('pen');
  const [color, setColor] = useState('#1769FF');
  const [textInput, setTextInput] = useState('');
  const [saving, setSaving] = useState(false);
  const drawingRef = useRef<DrawElement | null>(null);

  const loadSavedList = useCallback(() => {
    if (!user) return;
    apiFetch<{ boards: typeof savedBoards }>('/api/whiteboards')
      .then((res) => setSavedBoards(res.boards))
      .catch((err) => notify(err, 'error'));
  }, [user, notify]);

  useEffect(() => {
    loadSavedList();
  }, [loadSavedList]);

  useEffect(() => {
    const activeId = embeddedMeetingId || boardId;
    if (!activeId || !user) return;
    sendWsEvent('whiteboard:join', { boardId: activeId });
    const unsub = addWsListener((event, payload) => {
      if (event === 'whiteboard:delta') {
        const p = payload as { boardId: string; pages?: WhiteboardPageData[] };
        if (p.boardId === activeId && p.pages) {
          setPages(p.pages);
        }
      }
    });
    return unsub;
  }, [boardId, embeddedMeetingId, user, sendWsEvent, addWsListener]);

  // Render current page onto HTML5 canvas
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const current = pages[pageIdx];
    if (!current) return;

    const allEls = drawingRef.current ? [...current.elements, drawingRef.current] : current.elements;
    for (const el of allEls) {
      ctx.strokeStyle = el.tool === 'eraser' ? '#FFFFFF' : el.color;
      ctx.fillStyle = el.color;
      ctx.lineWidth = el.tool === 'eraser' ? 18 : el.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if ((el.tool === 'pen' || el.tool === 'eraser') && el.points && el.points.length > 0) {
        ctx.beginPath();
        ctx.moveTo(el.points[0].x, el.points[0].y);
        for (let i = 1; i < el.points.length; i++) {
          ctx.lineTo(el.points[i].x, el.points[i].y);
        }
        ctx.stroke();
      } else if (el.tool === 'rect' && el.x !== undefined && el.y !== undefined) {
        ctx.strokeRect(el.x, el.y, el.w || 0, el.h || 0);
      } else if (el.tool === 'circle' && el.x !== undefined && el.y !== undefined) {
        const radius = Math.hypot(el.w || 0, el.h || 0);
        ctx.beginPath();
        ctx.arc(el.x, el.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (el.tool === 'text' && el.x !== undefined && el.y !== undefined && el.text) {
        ctx.font = 'bold 18px "Cairo", "Plus Jakarta Sans", sans-serif';
        ctx.fillText(el.text, el.x, el.y);
      }
    }
  }, [pages, pageIdx]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const broadcastPages = (nextPages: WhiteboardPageData[]) => {
    const activeId = embeddedMeetingId || boardId;
    if (activeId && user) {
      sendWsEvent('whiteboard:delta', { boardId: activeId, pages: nextPages });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getCoords(e);
    if (tool === 'text') {
      const label = textInput.trim();
      if (!label) {
        notify(lang === 'ar' ? 'اكتب النص في مربع النص أولاً ثم انقر على اللوحة' : 'Enter text in the toolbar box first, then click the board', 'info');
        return;
      }
      const newEl: DrawElement = {
        id: `${Date.now()}`,
        tool: 'text',
        color,
        size: 3,
        x: pos.x,
        y: pos.y,
        text: label,
      };
      const nextPages = pages.map((p, i) => (i === pageIdx ? { ...p, elements: [...p.elements, newEl] } : p));
      setPages(nextPages);
      setRedoStack([]);
      broadcastPages(nextPages);
      return;
    }

    drawingRef.current = {
      id: `${Date.now()}`,
      tool,
      color,
      size: 3,
      points: tool === 'pen' || tool === 'eraser' ? [pos] : undefined,
      x: pos.x,
      y: pos.y,
      w: 0,
      h: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pos = getCoords(e);
    if (drawingRef.current.tool === 'pen' || drawingRef.current.tool === 'eraser') {
      drawingRef.current.points?.push(pos);
    } else {
      drawingRef.current.w = pos.x - (drawingRef.current.x || 0);
      drawingRef.current.h = pos.y - (drawingRef.current.y || 0);
    }
    renderCanvas();
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    const finalized = drawingRef.current;
    drawingRef.current = null;
    const nextPages = pages.map((p, i) => (i === pageIdx ? { ...p, elements: [...p.elements, finalized] } : p));
    setPages(nextPages);
    setRedoStack([]);
    broadcastPages(nextPages);
  };

  const handleUndo = () => {
    const cur = pages[pageIdx];
    if (!cur || cur.elements.length === 0) return;
    const popped = cur.elements[cur.elements.length - 1];
    setRedoStack((prev) => [...prev, popped]);
    const nextPages = pages.map((p, i) => (i === pageIdx ? { ...p, elements: p.elements.slice(0, -1) } : p));
    setPages(nextPages);
    broadcastPages(nextPages);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    const nextPages = pages.map((p, i) => (i === pageIdx ? { ...p, elements: [...p.elements, restored] } : p));
    setPages(nextPages);
    broadcastPages(nextPages);
  };

  const handleAddPage = () => {
    const next = [...pages, { id: `page-${pages.length + 1}`, elements: [] }];
    setPages(next);
    setPageIdx(next.length - 1);
    broadcastPages(next);
  };

  const handleClearPage = () => {
    const next = pages.map((p, i) => (i === pageIdx ? { ...p, elements: [] } : p));
    setPages(next);
    broadcastPages(next);
  };

  const handleSaveBoard = async () => {
    if (!user) {
      notify(lang === 'ar' ? 'سجّل الدخول لحفظ السبورة' : 'Sign in to save your whiteboard', 'info');
      return;
    }
    setSaving(true);
    try {
      if (boardId) {
        await apiFetch(`/api/whiteboards/${boardId}`, {
          method: 'PUT',
          body: JSON.stringify({ title, pages }),
        });
      } else {
        const res = await apiFetch<{ boardId: string }>('/api/whiteboards', {
          method: 'POST',
          body: JSON.stringify({ title, meetingId: embeddedMeetingId || null, pages }),
        });
        setBoardId(res.boardId);
      }
      loadSavedList();
      notify(lang === 'ar' ? 'تم حفظ السبورة في قاعدة البيانات' : 'Whiteboard saved to database', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBoard = async (id: string) => {
    try {
      const res = await apiFetch<{ board: { id: string; title: string; pages: WhiteboardPageData[] } }>(
        `/api/whiteboards/${id}`
      );
      setBoardId(res.board.id);
      setTitle(res.board.title);
      setPages(res.board.pages.length > 0 ? res.board.pages : [{ id: 'page-1', elements: [] }]);
      setPageIdx(0);
    } catch (err) {
      notify(err, 'error');
    }
  };

  const handleExportPdf = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width, canvas.height] });
    pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height);
    pdf.save(`${title.replace(/\s+/g, '_')}.pdf`);
    notify(lang === 'ar' ? 'تم تصدير الصفحة كملف PDF' : 'Exported current page as PDF', 'success');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <input
            aria-label="Whiteboard Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-64 sm:w-72 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-bold"
          />
          {user && savedBoards.length > 0 && (
            <select
              aria-label="Open saved whiteboard"
              value={boardId || ''}
              onChange={(e) => e.target.value && handleOpenBoard(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="">{lang === 'ar' ? 'فتح سبورة محفوظة...' : 'Reopen saved board...'}</option>
              {savedBoards.map((b) => (
                <option key={b.id} value={b.id}>{b.title}</option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveBoard}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? t.common.loading : t.common.save}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'pen', icon: Pen, label: 'Pen' },
            { id: 'rect', icon: Square, label: 'Rectangle' },
            { id: 'circle', icon: Circle, label: 'Circle' },
            { id: 'text', icon: Type, label: 'Text' },
            { id: 'eraser', icon: Eraser, label: 'Eraser' },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTool(item.id)}
              aria-label={item.label}
              className={`p-2 rounded-lg border text-xs flex items-center gap-1 ${
                tool === item.id
                  ? 'bg-[#1769FF] border-[#1769FF] text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}

        <input
          type="color"
          aria-label="Stroke color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          className="w-8 h-8 rounded cursor-pointer border-0"
        />

        {tool === 'text' && (
          <input
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={lang === 'ar' ? 'اكتب النص هنا ثم انقر على اللوحة' : 'Type text then click canvas'}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
          />
        )}

        <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

        <button type="button" onClick={handleUndo} aria-label="Undo" className="p-2 rounded-lg border border-slate-200 dark:border-slate-700">
          <Undo2 className="w-4 h-4" />
        </button>
        <button type="button" onClick={handleRedo} aria-label="Redo" className="p-2 rounded-lg border border-slate-200 dark:border-slate-700">
          <Redo2 className="w-4 h-4" />
        </button>
        <button type="button" onClick={handleClearPage} aria-label="Clear Page" className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600">
          <Trash2 className="w-4 h-4" />
        </button>

        <div className="ms-auto flex items-center gap-1.5">
          {pages.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPageIdx(idx)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums ${
                idx === pageIdx ? 'bg-[#071A3D] text-white' : 'bg-slate-100 dark:bg-slate-800'
              }`}
            >
              {idx + 1}
            </button>
          ))}
          <button
            type="button"
            onClick={handleAddPage}
            aria-label="Add Page"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white">
        <canvas
          ref={canvasRef}
          width={960}
          height={520}
          data-testid="edu-whiteboard-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="w-full h-auto touch-none cursor-crosshair block"
        />
      </div>
    </div>
  );
}

// ==========================================
// EDU LEARN LIVE CLASSROOM
// ==========================================
export function LiveClassroomPage() {
  const { roomId } = useParams<{ roomId?: string }>();
  const { user, lang, t, wsConnected, sendWsEvent, addWsListener, notify } = useApp();
  const [meetings, setMeetings] = useState<Array<{ id: string; title: string; host_name: string; scheduled_for: string; attendance_count: number }>>([]);
  const [activeMeeting, setActiveMeeting] = useState<{ id: string; title: string; host_name: string; recording_consent_required: number } | null>(null);
  const [attendance, setAttendance] = useState<Array<{ user_id: string; full_name: string; role: string; joined_at: string }>>([]);
  const [participants, setParticipants] = useState<Array<{ userId: string; name: string; role: string }>>([]);
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; senderName: string; body: string; createdAt: string }>>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [showWhiteboard, setShowWhiteboard] = useState(false);

  // WebRTC Media State (honest status, never pretends video works if stream not active)
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);

  const loadLiveContent = useCallback(() => {
    if (!user) return;
    setLoadError(null);
    if (!roomId) {
      apiFetch<{ meetings: typeof meetings }>('/api/live/meetings')
        .then((res) => setMeetings(res.meetings))
        .catch((err) => setLoadError(err));
    } else {
      apiFetch<{ meeting: NonNullable<typeof activeMeeting>; attendance: typeof attendance }>(`/api/live/meetings/${roomId}`)
        .then((res) => {
          setActiveMeeting(res.meeting);
          setAttendance(res.attendance);
        })
        .catch((err) => setLoadError(err));
    }
  }, [roomId, user]);

  useEffect(() => {
    loadLiveContent();
  }, [loadLiveContent]);

  useEffect(() => {
    if (!roomId || !wsConnected) return;
    sendWsEvent('live:join', { roomId });
    const unsub = addWsListener((event, payload) => {
      if (event === 'live:participants') {
        const p = payload as { roomId: string; participants: typeof participants };
        if (p.roomId === roomId) {
          setParticipants(p.participants);
          apiFetch<{ attendance: typeof attendance }>(`/api/live/meetings/${roomId}`)
            .then((res) => setAttendance(res.attendance))
            .catch(() => {});
        }
      } else if (event === 'live:chat') {
        const m = payload as { id: string; roomId: string; senderName: string; body: string; createdAt: string };
        if (m.roomId === roomId) {
          setChatMessages((prev) => [...prev, m]);
        }
      }
    });
    return unsub;
  }, [roomId, wsConnected, sendWsEvent, addWsListener]);

  useEffect(() => {
    return () => {
      localStream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [localStream]);

  const startLocalMedia = async (video: boolean, audio: boolean) => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaNotice(
          lang === 'ar'
            ? 'المتصفح أو الاتصال الحالي لا يدعم الوصول المباشر للكاميرا/الميكروفون (يتطلب HTTPS أو localhost).'
            : 'Browser media capture unavailable in this context (requires HTTPS or localhost permissions).'
        );
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video, audio });
      setLocalStream(stream);
      setCamOn(video);
      setMicOn(audio);
      setMediaNotice(null);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
    } catch (err) {
      const friendly = getFriendlyClientError(err, lang);
      setMediaNotice(friendly.fullText);
      notify(err, 'error');
    }
  };

  const handleScreenShare = async () => {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setMediaNotice(
          lang === 'ar'
            ? 'مشاركة الشاشة غير مدعومة في هذا المتصفح أو الاتصال الحالي.'
            : 'Screen sharing is not supported in this browser context.'
        );
        return;
      }
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      setLocalStream(screen);
      if (localVideoRef.current) localVideoRef.current.srcObject = screen;
      setMediaNotice(null);
    } catch (err) {
      if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'NotAllowedError') {
        const msg =
          lang === 'ar'
            ? 'تم إلغاء مشاركة الشاشة أو لم يتم منح الإذن. اختر نافذة أو شاشة للمشاركة وأعد المحاولة.'
            : 'Screen sharing permission was denied or cancelled. Allow screen capture in your browser to share.';
        setMediaNotice(msg);
        return;
      }
      const friendly = getFriendlyClientError(err, lang);
      setMediaNotice(friendly.fullText);
    }
  };

  const sendRoomChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomId || !chatDraft.trim()) return;
    sendWsEvent('live:chat', { roomId, body: chatDraft.trim() });
    setChatDraft('');
  };

  if (!roomId) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.live}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t.home.liveIntroDesc}</p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-300">
          {lang === 'ar'
            ? 'ملاحظة البنية المحلية: الإشارات (Signaling) والدردشة وتسجيل الحضور والسبورة تعمل عبر خادم WebSocket المحلي بدون قيود وقت أو عدد مشاركين. مكالمات الفيديو عبر شبكات مختلفة تتطلب مستقبلاً خادم TURN/STUN خارجي.'
            : 'Local architecture note: Signaling, chat, attendance, and whiteboard run on the local WebSocket server with zero time/participant limits. Cross-network WebRTC calls require external STUN/TURN relays.'}
        </div>

        {Boolean(loadError) && meetings.length === 0 ? (
          <ErrorBanner error={loadError} onRetry={loadLiveContent} />
        ) : meetings.length === 0 ? (
          <EmptyState
            title={lang === 'ar' ? 'لا توجد فصول مباشرة مجدولة حالياً' : 'No live classrooms scheduled yet'}
            description={lang === 'ar' ? 'يمكن للمعلم جدولة فصل مباشر من لوحة تحكم المعلم.' : 'Teachers can create live classrooms from the Teacher Dashboard.'}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {meetings.map((m) => (
              <Link
                key={m.id}
                to={`/live/${m.id}`}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-[#1769FF] space-y-2"
              >
                <h2 className="font-bold text-[#071A3D] dark:text-white">{m.title}</h2>
                <p className="text-xs text-slate-500 tabular-nums">
                  {m.host_name} · {m.attendance_count} {lang === 'ar' ? 'حضور' : 'attended'}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{activeMeeting?.title || 'Live Room'}</h1>
          <p className="text-xs text-slate-500">
            {wsConnected
              ? lang === 'ar'
                ? 'خادم الإشارات متصل · تم تسجيل الحضور'
                : 'Signaling connected · Attendance recorded'
              : lang === 'ar'
              ? 'جاري الاتصال...'
              : 'Connecting...'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => startLocalMedia(true, true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold"
          >
            {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            <span>{lang === 'ar' ? 'تشغيل الكاميرا والصوت' : 'Start Camera & Mic'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (localStream) {
                localStream.getAudioTracks().forEach((tr) => (tr.enabled = !micOn));
                setMicOn(!micOn);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            <span>{micOn ? 'Mute' : 'Unmute'}</span>
          </button>
          <button
            type="button"
            onClick={handleScreenShare}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            <MonitorUp className="w-4 h-4" />
            <span>{lang === 'ar' ? 'مشاركة الشاشة' : 'Share Screen'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowWhiteboard((v) => !v)}
            className="px-3 py-2 rounded-xl border border-[#1769FF] text-[#1769FF] text-xs font-semibold"
          >
            {showWhiteboard ? (lang === 'ar' ? 'إخفاء السبورة' : 'Hide Whiteboard') : t.sidebar.whiteboard}
          </button>
        </div>
      </div>

      {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadLiveContent} />}

      {mediaNotice && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-100">
          {mediaNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#071A3D] aspect-video flex items-center justify-center overflow-hidden">
            {localStream ? (
              <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            ) : (
              <p className="text-sm text-slate-300 px-6 text-center">
                {lang === 'ar'
                  ? 'البث المرئي غير نشط حتى تمنح إذن الكاميرا أو مشاركة الشاشة.'
                  : 'Video stream is inactive until you enable your camera or share your screen.'}
              </p>
            )}
          </div>

          {showWhiteboard && <WhiteboardPage embeddedMeetingId={roomId} />}

          {/* Consent-gated recording notice */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-4 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={recordingConsent}
                onChange={(e) => {
                  setRecordingConsent(e.target.checked);
                  notify(
                    e.target.checked
                      ? lang === 'ar'
                        ? 'تم توثيق موافقة التسجيل'
                        : 'Recording consent acknowledged'
                      : lang === 'ar'
                      ? 'التسجيل معطل'
                      : 'Recording disabled',
                    'info'
                  );
                }}
              />
              <span>
                {lang === 'ar'
                  ? 'موافقة المشاركين مطلوبة قبل أي تسجيل للجلسة'
                  : 'Participant consent required before any session recording'}
              </span>
            </label>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-4">
          {/* Attendance & Connected Participants */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
            <h2 className="text-sm font-bold text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'الحضور المتصلون' : 'Connected & Attendance'} ({participants.length || attendance.length})
            </h2>
            <div className="space-y-1 text-xs max-h-36 overflow-y-auto">
              {attendance.map((a) => (
                <div key={a.user_id} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span>{a.full_name}</span>
                  <span className="text-slate-400">{a.role}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Live Room Chat */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col h-80">
            <h2 className="text-sm font-bold text-[#071A3D] dark:text-white mb-2">
              {lang === 'ar' ? 'محادثة الفصل المباشر' : 'Classroom Chat'}
            </h2>
            <div className="flex-1 overflow-y-auto space-y-2 text-xs">
              {chatMessages.map((cm) => (
                <p key={cm.id}>
                  <strong>{cm.senderName}:</strong> {cm.body}
                </p>
              ))}
            </div>
            <form onSubmit={sendRoomChat} className="pt-2 flex gap-2">
              <input
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder={lang === 'ar' ? 'رسالة للفصل...' : 'Message room...'}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
              />
              <button type="submit" aria-label="Send room message" className="p-2 rounded-lg bg-[#1769FF] text-white">
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
