import { useCallback, useEffect, useState } from 'react';
import {
  Upload,
  Plus,
  Trash2,
  Save,
  Play,
  Pause,
  Square,
  Download,
  Lock,
  Unlock,
  LogOut,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Gavel,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useServerCountdown } from '../hooks/useServerCountdown';

const STATUS_STYLES = {
  PENDING: 'bg-slate-800 text-slate-300 border-slate-700',
  LIVE: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 animate-pulse',
  SOLD: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  UNSOLD: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
};

export default function MasterDashboard({ token, socket, connected, onLogout }) {
  const [config, setConfig] = useState({
    totalBudget: 10000,
    baseBidAmount: 500,
    bidIncrement: 100,
    timerSeconds: 30,
    maxProblemsPerTeam: 2,
    rulesLocked: false,
  });
  const [problems, setProblems] = useState([]);
  const [teams, setTeams] = useState([]);
  const [activeLot, setActiveLot] = useState(null);
  const [bidHistory, setBidHistory] = useState([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  // PDF Preview Table state
  const [previewRows, setPreviewRows] = useState([]);
  const [editingIdx, setEditingIdx] = useState(null);
  const [parsingPdf, setParsingPdf] = useState(false);

  const [banner, setBanner] = useState({ type: '', text: '' });
  const [busyAction, setBusyAction] = useState('');

  const secondsLeft = useServerCountdown({
    endsAt: activeLot?.endsAt,
    isPaused: activeLot?.isPaused,
    remainingMsOnPause: activeLot?.remainingMsOnPause,
    serverOffsetMs,
  });

  const showBanner = (type, text) => {
    setBanner({ type, text });
    setTimeout(() => setBanner((prev) => (prev.text === text ? { type: '', text: '' } : prev)), 4000);
  };

  const loadMasterState = useCallback(async () => {
    try {
      const [masterData, auctionData] = await Promise.all([
        apiRequest('/api/master/state', { token }),
        apiRequest('/api/auction/state', { token }),
      ]);
      if (masterData.config) setConfig(masterData.config);
      if (masterData.problems) setProblems(masterData.problems);
      if (masterData.teams) setTeams(masterData.teams);
      if (auctionData.activeLot !== undefined) setActiveLot(auctionData.activeLot);
      if (auctionData.bidHistory) setBidHistory(auctionData.bidHistory);
      if (auctionData.serverNow) setServerOffsetMs(auctionData.serverNow - Date.now());
    } catch (err) {
      showBanner('error', err.message);
    }
  }, [token]);

  useEffect(() => {
    loadMasterState();
  }, [loadMasterState]);

  useEffect(() => {
    if (!socket) return undefined;

    const onLotLive = ({ lot, config: nextConfig, serverNow }) => {
      setActiveLot(lot);
      if (nextConfig) setConfig(nextConfig);
      setBidHistory([]);
      if (serverNow) setServerOffsetMs(serverNow - Date.now());
    };

    const onBidUpdated = ({ lot, bidLog, serverNow }) => {
      setActiveLot(lot);
      if (bidLog) setBidHistory((prev) => [bidLog, ...prev].slice(0, 50));
      if (serverNow) setServerOffsetMs(serverNow - Date.now());
    };

    const onTimerToggled = ({ lot, serverNow }) => {
      setActiveLot(lot);
      if (serverNow) setServerOffsetMs(serverNow - Date.now());
    };

    const onTimerSync = ({ serverNow, endsAt, isPaused, remainingMsOnPause }) => {
      if (serverNow) setServerOffsetMs(serverNow - Date.now());
      setActiveLot((prev) =>
        prev ? { ...prev, endsAt, isPaused, remainingMsOnPause } : prev
      );
    };

    const onLotClosed = () => {
      setActiveLot(null);
      loadMasterState();
    };

    const onQueueUpdated = ({ problems: nextProblems }) => {
      if (nextProblems) setProblems(nextProblems);
    };

    const onConfigUpdated = ({ config: nextConfig }) => {
      if (nextConfig) setConfig(nextConfig);
    };

    socket.on('lot:live', onLotLive);
    socket.on('lot:bid_updated', onBidUpdated);
    socket.on('lot:timer_toggled', onTimerToggled);
    socket.on('timer:sync', onTimerSync);
    socket.on('lot:closed', onLotClosed);
    socket.on('queue:updated', onQueueUpdated);
    socket.on('config:updated', onConfigUpdated);

    return () => {
      socket.off('lot:live', onLotLive);
      socket.off('lot:bid_updated', onBidUpdated);
      socket.off('lot:timer_toggled', onTimerToggled);
      socket.off('timer:sync', onTimerSync);
      socket.off('lot:closed', onLotClosed);
      socket.off('queue:updated', onQueueUpdated);
      socket.off('config:updated', onConfigUpdated);
    };
  }, [socket, loadMasterState]);

  // PDF Upload & Parse
  const handlePdfUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingPdf(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const data = await apiRequest('/api/master/parse-pdf', {
        method: 'POST',
        token,
        body: formData,
        isFormData: true,
      });
      setPreviewRows(data.problems || []);
      setEditingIdx(null);
      showBanner('success', `Extracted ${data.problems?.length || 0} problem statements from PDF.`);
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setParsingPdf(false);
      e.target.value = '';
    }
  };

  const handleAddPreviewRow = () => {
    const nextIdx = previewRows.length + 1;
    setPreviewRows((prev) => [
      ...prev,
      { problemId: `PS-${String(nextIdx).padStart(2, '0')}`, statement: '' },
    ]);
    setEditingIdx(previewRows.length);
  };

  const handleUpdatePreviewRow = (index, field, value) => {
    setPreviewRows((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const handleDeletePreviewRow = (index) => {
    setPreviewRows((prev) => prev.filter((_, idx) => idx !== index));
    if (editingIdx === index) setEditingIdx(null);
  };

  const handleSaveQueue = async () => {
    setBusyAction('queue');
    try {
      const data = await apiRequest('/api/master/problems/queue', {
        method: 'POST',
        token,
        body: { problems: previewRows },
      });
      setProblems(data.problems || []);
      setPreviewRows([]);
      setEditingIdx(null);
      showBanner('success', 'Problem statements saved to auction queue.');
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  // Global Auction Rules
  const handleSaveConfig = async (lockAfterSave = false) => {
    setBusyAction('config');
    try {
      const payload = {
        totalBudget: Number(config.totalBudget),
        baseBidAmount: Number(config.baseBidAmount),
        bidIncrement: Number(config.bidIncrement),
        timerSeconds: Number(config.timerSeconds),
        rulesLocked: lockAfterSave ? true : config.rulesLocked,
      };
      const data = await apiRequest('/api/master/config', {
        method: 'PUT',
        token,
        body: payload,
      });
      setConfig(data.config);
      showBanner('success', lockAfterSave ? 'Auction rules saved and locked.' : 'Auction rules updated.');
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleUnlockRules = async () => {
    setBusyAction('config');
    try {
      const data = await apiRequest('/api/master/config', {
        method: 'PUT',
        token,
        body: { rulesLocked: false },
      });
      setConfig(data.config);
      showBanner('success', 'Auction rules unlocked for editing.');
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  // Stage Controls
  const handlePushNext = async () => {
    setBusyAction('push');
    try {
      await apiRequest('/api/master/lot/push-next', { method: 'POST', token });
      showBanner('success', 'Next problem pushed LIVE!');
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  const handlePauseResume = async () => {
    setBusyAction('pause');
    try {
      await apiRequest('/api/master/lot/pause-resume', { method: 'POST', token });
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleForceClose = async () => {
    setBusyAction('close');
    try {
      await apiRequest('/api/master/lot/force-close', { method: 'POST', token });
      showBanner('success', 'Active lot closed.');
    } catch (err) {
      showBanner('error', err.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleExportCsv = async () => {
    try {
      const csv = await apiRequest('/api/master/export-csv', { token });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hackathon-final-allocations.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showBanner('error', err.message);
    }
  };

  const counts = {
    PENDING: problems.filter((p) => p.status === 'PENDING').length,
    LIVE: problems.filter((p) => p.status === 'LIVE').length,
    SOLD: problems.filter((p) => p.status === 'SOLD').length,
    UNSOLD: problems.filter((p) => p.status === 'UNSOLD').length,
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300">
              <Gavel className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white sm:text-lg">
                Master Admin Control Room
              </h1>
              <p className="text-xs text-slate-400">
                100-Team Real-Time Hackathon Auction
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                connected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {connected ? 'Socket Live' : 'Reconnecting'}
            </span>

            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>

            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {banner.text && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
              banner.type === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {banner.type === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {/* Row 1: Live Stage Controls + Active Lot Monitor */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                Live Stage Controls
              </h2>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handlePushNext}
                  disabled={Boolean(activeLot) || counts.PENDING === 0 || busyAction === 'push'}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" />
                  Push Next Problem Live
                </button>
                <button
                  onClick={handlePauseResume}
                  disabled={!activeLot || busyAction === 'pause'}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {activeLot?.isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  {activeLot?.isPaused ? 'Resume Timer' : 'Pause Timer'}
                </button>
                <button
                  onClick={handleForceClose}
                  disabled={!activeLot || busyAction === 'close'}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5" />
                  Force Close Lot
                </button>
              </div>
            </div>

            {activeLot ? (
              <div className="rounded-xl border border-emerald-500/30 bg-slate-950/90 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-lg bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 font-mono text-xs font-bold text-emerald-300">
                      {activeLot.problemId}
                    </span>
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      {activeLot.isPaused ? 'PAUSED' : 'LIVE AUCTION'}
                    </span>
                  </div>
                  <div className="font-mono text-3xl font-extrabold tabular-nums text-white">
                    {String(secondsLeft).padStart(2, '0')}s
                  </div>
                </div>

                <p className="text-base font-medium leading-relaxed text-slate-100">
                  {activeLot.statement}
                </p>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                  <div>
                    <p className="text-xs uppercase text-slate-400">Current Highest Bid</p>
                    <p className="font-mono text-2xl font-bold tabular-nums text-cyan-300">
                      {activeLot.currentBid > 0 ? activeLot.currentBid.toLocaleString() : 'No Bids Yet'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs uppercase text-slate-400">Leading Team</p>
                    <p className="text-base font-bold text-white truncate">
                      {activeLot.leadingTeamName
                        ? `${activeLot.leadingTeamName} (${activeLot.leadingTeamId})`
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/50 text-center p-6">
                <p className="text-sm font-semibold text-slate-300">No Active Lot on Stage</p>
                <p className="mt-1 text-xs text-slate-500">
                  {counts.PENDING > 0
                    ? `${counts.PENDING} problem(s) waiting in queue. Click "Push Next Problem Live" to begin.`
                    : 'Upload and save a PDF of problem statements below to populate the queue.'}
                </p>
              </div>
            )}

            {/* Recent Bid Feed */}
            {activeLot && (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Live Bid Feed ({bidHistory.length})
                </p>
                <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {bidHistory.length === 0 ? (
                    <p className="text-xs text-slate-500">Waiting for opening bid...</p>
                  ) : (
                    bidHistory.map((b) => (
                      <div
                        key={b._id || `${b.teamId}-${b.amount}`}
                        className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-1.5 text-xs"
                      >
                        <span className="font-semibold text-slate-200">
                          {b.teamName} <span className="font-mono text-slate-400">({b.teamId})</span>
                        </span>
                        <span className="font-mono font-bold text-cyan-300 tabular-nums">
                          {b.amount.toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Global Auction Rules */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                Global Auction Rules
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  config.rulesLocked
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {config.rulesLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                {config.rulesLocked ? 'Locked' : 'Editable'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">
                  Team Total Budget
                </label>
                <input
                  type="number"
                  disabled={config.rulesLocked}
                  value={config.totalBudget}
                  onChange={(e) => setConfig({ ...config, totalBudget: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">
                  Base Bid Amount
                </label>
                <input
                  type="number"
                  disabled={config.rulesLocked}
                  value={config.baseBidAmount}
                  onChange={(e) => setConfig({ ...config, baseBidAmount: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">
                  Fixed Bid Increment
                </label>
                <input
                  type="number"
                  disabled={config.rulesLocked}
                  value={config.bidIncrement}
                  onChange={(e) => setConfig({ ...config, bidIncrement: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">
                  Timer Seconds
                </label>
                <input
                  type="number"
                  disabled={config.rulesLocked}
                  value={config.timerSeconds}
                  onChange={(e) => setConfig({ ...config, timerSeconds: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                />
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs">
              <span className="text-slate-400">Max Problems Per Team (Fixed Cap)</span>
              <span className="font-mono font-bold text-cyan-300">2</span>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {!config.rulesLocked ? (
                <>
                  <button
                    onClick={() => handleSaveConfig(false)}
                    disabled={busyAction === 'config'}
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-white hover:bg-slate-700"
                  >
                    Save Draft
                  </button>
                  <button
                    onClick={() => handleSaveConfig(true)}
                    disabled={busyAction === 'config'}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Lock Rules
                  </button>
                </>
              ) : (
                <button
                  onClick={handleUnlockRules}
                  disabled={Boolean(activeLot) || busyAction === 'config'}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock Rules (Only when no lot is LIVE)
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Row 2: PDF Ingestion & Editable Line-by-Line Preview */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                PDF Ingestion & Line-by-Line Preview
              </h2>
              <p className="text-xs text-slate-400">
                Upload a PDF of Problem IDs & Statements, review/edit every row, then save to the queue.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400">
                <Upload className="h-3.5 w-3.5" />
                {parsingPdf ? 'Parsing PDF...' : 'Upload PDF'}
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={handlePdfUpload}
                  className="hidden"
                />
              </label>
              <button
                onClick={handleAddPreviewRow}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Row
              </button>
              {previewRows.length > 0 && (
                <button
                  onClick={handleSaveQueue}
                  disabled={busyAction === 'queue'}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save {previewRows.length} to Queue
                </button>
              )}
            </div>
          </div>

          {previewRows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3 w-36">Problem ID</th>
                    <th className="px-4 py-3">Problem Statement</th>
                    <th className="px-4 py-3 w-32 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 bg-slate-900/50">
                  {previewRows.map((row, idx) => {
                    const isEditing = editingIdx === idx;
                    return (
                      <tr key={idx} className="hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 align-top">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.problemId}
                              onChange={(e) => handleUpdatePreviewRow(idx, 'problemId', e.target.value)}
                              className="w-full rounded-lg border border-cyan-500/50 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
                            />
                          ) : (
                            <span className="font-mono text-xs font-bold text-cyan-300">
                              {row.problemId}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 align-top">
                          {isEditing ? (
                            <textarea
                              rows={2}
                              value={row.statement}
                              onChange={(e) => handleUpdatePreviewRow(idx, 'statement', e.target.value)}
                              className="w-full rounded-lg border border-cyan-500/50 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                            />
                          ) : (
                            <span className="text-xs text-slate-200">{row.statement}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 align-top text-right space-x-2">
                          <button
                            onClick={() => setEditingIdx(isEditing ? null : idx)}
                            className="text-xs font-semibold text-cyan-300 hover:text-cyan-200"
                          >
                            {isEditing ? 'Done' : 'Edit'}
                          </button>
                          <button
                            onClick={() => handleDeletePreviewRow(idx)}
                            className="inline-flex items-center text-rose-400 hover:text-rose-300"
                            title="Delete Row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Row 3: Auction Queue & Team Summary */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                Auction Problem Queue ({problems.length})
              </h2>
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                <span className="rounded-md bg-slate-800 px-2 py-0.5 text-slate-300">PENDING: {counts.PENDING}</span>
                <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-emerald-300">LIVE: {counts.LIVE}</span>
                <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-cyan-300">SOLD: {counts.SOLD}</span>
                <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">UNSOLD: {counts.UNSOLD}</span>
              </div>
            </div>

            <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-950 uppercase text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5">ID</th>
                    <th className="px-3 py-2.5">Statement</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Winner / Bid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {problems.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                        No problems queued yet.
                      </td>
                    </tr>
                  ) : (
                    problems.map((p) => (
                      <tr key={p._id || p.problemId} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono font-bold text-cyan-300 whitespace-nowrap">
                          {p.problemId}
                        </td>
                        <td className="px-3 py-2.5 text-slate-200 max-w-md">{p.statement}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                              STATUS_STYLES[p.status] || ''
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                          {p.status === 'SOLD' ? (
                            <span className="text-emerald-300">
                              {p.winningTeamId} • {p.winningBid?.toLocaleString()}
                            </span>
                          ) : p.status === 'LIVE' ? (
                            <span className="text-cyan-300">
                              {p.leadingTeamId ? `${p.leadingTeamId} • ${p.currentBid}` : 'Open'}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3">
              Team Allocations ({teams.filter((t) => t.wonProblems?.length > 0).length} / {teams.length} Won)
            </h2>
            <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
              {teams.map((t) => {
                const avail = Math.max(0, t.totalBudget - t.spentBudget - t.lockedBudget);
                return (
                  <div
                    key={t.teamId}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-200 truncate">{t.teamName}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {t.teamId} • Avail: {avail.toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 font-mono font-bold ${
                        t.wonProblems?.length >= 2
                          ? 'bg-amber-500/20 text-amber-300'
                          : t.wonProblems?.length === 1
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {t.wonProblems?.length || 0}/2
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
