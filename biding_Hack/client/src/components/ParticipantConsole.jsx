import { useCallback, useEffect, useState } from 'react';
import {
  Wallet,
  Trophy,
  Timer,
  Eye,
  Gavel,
  SkipForward,
  LogOut,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useServerCountdown } from '../hooks/useServerCountdown';

export default function ParticipantConsole({ token, initialUser, socket, connected, onLogout }) {
  const [team, setTeam] = useState(initialUser);
  const [config, setConfig] = useState({
    baseBidAmount: 500,
    bidIncrement: 100,
    timerSeconds: 30,
    maxProblemsPerTeam: 2,
  });
  const [activeLot, setActiveLot] = useState(null);
  const [bidHistory, setBidHistory] = useState([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [toast, setToast] = useState({ type: '', text: '' });

  const secondsLeft = useServerCountdown({
    endsAt: activeLot?.endsAt,
    isPaused: activeLot?.isPaused,
    remainingMsOnPause: activeLot?.remainingMsOnPause,
    serverOffsetMs,
  });

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast((prev) => (prev.text === text ? { type: '', text: '' } : prev)), 3500);
  };

  const hydrateState = useCallback(async () => {
    try {
      const data = await apiRequest('/api/auction/state', { token });
      if (data.user) setTeam(data.user);
      if (data.config) setConfig(data.config);
      setActiveLot(data.activeLot || null);
      setBidHistory(data.bidHistory || []);
      if (data.serverNow) setServerOffsetMs(data.serverNow - Date.now());
    } catch (err) {
      showToast('error', err.message);
    }
  }, [token]);

  useEffect(() => {
    hydrateState();
  }, [hydrateState]);

  useEffect(() => {
    if (!socket) return undefined;

    const onLotLive = ({ lot, config: nextConfig, serverNow }) => {
      setActiveLot(lot);
      if (nextConfig) setConfig(nextConfig);
      setBidHistory([]);
      if (serverNow) setServerOffsetMs(serverNow - Date.now());
      showToast('info', `New Problem Live: ${lot.problemId}`);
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

    const onLotClosed = ({ lot }) => {
      setActiveLot(null);
      if (lot?.status === 'SOLD' && lot?.winningTeamId === team?.teamId) {
        showToast('success', `You won ${lot.problemId} for ${lot.winningBid.toLocaleString()}!`);
      } else if (lot?.status === 'SOLD') {
        showToast('info', `${lot.problemId} sold to ${lot.winningTeamName}.`);
      } else {
        showToast('info', `${lot?.problemId || 'Lot'} closed UNSOLD.`);
      }
      hydrateState();
    };

    const onWalletUpdated = ({ team: updatedTeam }) => {
      if (updatedTeam) setTeam(updatedTeam);
    };

    const onLotIgnored = ({ problemId, ignoredTeams }) => {
      setActiveLot((prev) =>
        prev && prev.problemId === problemId ? { ...prev, ignoredTeams } : prev
      );
    };

    const onConfigUpdated = ({ config: nextConfig }) => {
      if (nextConfig) setConfig(nextConfig);
    };

    const onWalletsReset = () => {
      hydrateState();
    };

    socket.on('lot:live', onLotLive);
    socket.on('lot:bid_updated', onBidUpdated);
    socket.on('lot:timer_toggled', onTimerToggled);
    socket.on('timer:sync', onTimerSync);
    socket.on('lot:closed', onLotClosed);
    socket.on('team:wallet_updated', onWalletUpdated);
    socket.on('lot:ignored', onLotIgnored);
    socket.on('config:updated', onConfigUpdated);
    socket.on('wallets:reset', onWalletsReset);

    return () => {
      socket.off('lot:live', onLotLive);
      socket.off('lot:bid_updated', onBidUpdated);
      socket.off('lot:timer_toggled', onTimerToggled);
      socket.off('timer:sync', onTimerSync);
      socket.off('lot:closed', onLotClosed);
      socket.off('team:wallet_updated', onWalletUpdated);
      socket.off('lot:ignored', onLotIgnored);
      socket.off('config:updated', onConfigUpdated);
      socket.off('wallets:reset', onWalletsReset);
    };
  }, [socket, team?.teamId, hydrateState]);

  const wonCount = team?.wonProblems?.length || 0;
  const maxWon = config?.maxProblemsPerTeam || 2;
  const isCappedOut = wonCount >= maxWon;

  const isLeading = Boolean(activeLot && activeLot.leadingTeamId === team?.teamId);
  const isIgnored = Boolean(activeLot && activeLot.ignoredTeams?.includes(team?.teamId));
  const isSpectator = isCappedOut || isIgnored;

  const availableBudget = Math.max(
    0,
    (team?.totalBudget || 0) - (team?.spentBudget || 0) - (team?.lockedBudget || 0)
  );

  const nextBidAmount =
    activeLot && activeLot.currentBid > 0 && activeLot.leadingTeamId
      ? activeLot.currentBid + (config?.bidIncrement || 100)
      : config?.baseBidAmount || 500;

  const canPlaceBid =
    Boolean(activeLot) &&
    !activeLot.isPaused &&
    secondsLeft > 0 &&
    !isSpectator &&
    !isLeading &&
    availableBudget >= nextBidAmount &&
    !actionBusy;

  const handlePlaceBid = () => {
    if (!canPlaceBid || !socket) return;
    setActionBusy(true);
    socket.emit('bid:place', { problemId: activeLot.problemId }, (res) => {
      setActionBusy(false);
      if (!res?.ok) {
        showToast('error', res?.error || 'Bid rejected.');
      }
    });
  };

  const handleIgnoreLot = () => {
    if (!activeLot || isLeading || isSpectator || actionBusy || !socket) return;
    setActionBusy(true);
    socket.emit('lot:ignore', { problemId: activeLot.problemId }, (res) => {
      setActionBusy(false);
      if (!res?.ok) {
        showToast('error', res?.error || 'Unable to ignore lot.');
      } else {
        showToast('info', 'Entered Spectator Mode for this lot.');
      }
    });
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* 3-Bucket Wallet Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 font-mono text-xs font-bold">
                {team?.teamId?.replace('TEAM_', '#') || 'TM'}
              </div>
              <div>
                <h1 className="text-base font-bold text-white sm:text-lg">{team?.teamName}</h1>
                <p className="font-mono text-xs text-slate-400">{team?.teamId}</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  connected
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                }`}
              >
                {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                {connected ? 'Live' : 'Offline'}
              </span>

              <button
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>

          {/* 3-Bucket Wallet Metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Total Budget</p>
              <p className="font-mono text-base font-bold tabular-nums text-white">
                {(team?.totalBudget || 0).toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300 flex items-center gap-1">
                <Wallet className="h-3 w-3" /> Available
              </p>
              <p className="font-mono text-base font-extrabold tabular-nums text-emerald-300">
                {availableBudget.toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-amber-300">Locked in Bid</p>
              <p className="font-mono text-base font-bold tabular-nums text-amber-200">
                {(team?.lockedBudget || 0).toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Spent</p>
              <p className="font-mono text-base font-bold tabular-nums text-slate-200">
                {(team?.spentBudget || 0).toLocaleString()}
              </p>
            </div>

            <div className="col-span-2 sm:col-span-1 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-cyan-300 flex items-center gap-1">
                <Trophy className="h-3 w-3" /> Problems Won
              </p>
              <p className="font-mono text-base font-extrabold tabular-nums text-cyan-200">
                {wonCount} / {maxWon}
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {toast.text && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
              toast.type === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : toast.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
            }`}
          >
            {toast.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {/* 2-Problem Cap Lockout Banner */}
        {isCappedOut && (
          <div className="flex items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-200">
            <Lock className="h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <p className="text-sm font-bold">2-Problem Cap Reached — Spectator Mode Locked</p>
              <p className="text-xs text-amber-200/80">
                Your team has won the maximum of 2 problem statements. Bidding and ignore controls are permanently disabled.
              </p>
            </div>
          </div>
        )}

        {/* Active Stage + Bid History */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Active Stage View */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/75 p-6 flex flex-col justify-between space-y-6">
            {activeLot ? (
              <>
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="rounded-lg bg-emerald-500/20 border border-emerald-500/40 px-3 py-1 font-mono text-sm font-bold text-emerald-300">
                        {activeLot.problemId}
                      </span>
                      {isSpectator && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-600 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-300">
                          <Eye className="h-3.5 w-3.5" />
                          Spectator Mode
                        </span>
                      )}
                    </div>

                    <div
                      className={`flex items-center gap-2 rounded-xl border px-3.5 py-1.5 font-mono text-2xl font-extrabold tabular-nums ${
                        activeLot.isPaused
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                          : secondsLeft <= 5
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-300 animate-pulse'
                          : 'border-slate-700 bg-slate-950 text-white'
                      }`}
                    >
                      <Timer className="h-5 w-5" />
                      {activeLot.isPaused ? `PAUSED (${secondsLeft}s)` : `${String(secondsLeft).padStart(2, '0')}s`}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                      Problem Statement
                    </p>
                    <p className="text-lg font-medium leading-relaxed text-white">
                      {activeLot.statement}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
                      <p className="text-xs uppercase tracking-wider text-slate-400">
                        Current Highest Bid
                      </p>
                      <p className="mt-1 font-mono text-3xl font-extrabold tabular-nums text-cyan-300">
                        {activeLot.currentBid > 0
                          ? activeLot.currentBid.toLocaleString()
                          : `Base: ${config.baseBidAmount.toLocaleString()}`}
                      </p>
                    </div>

                    <div
                      className={`rounded-xl border p-4 ${
                        isLeading
                          ? 'border-emerald-500/50 bg-emerald-500/15'
                          : 'border-slate-800 bg-slate-950/70'
                      }`}
                    >
                      <p className="text-xs uppercase tracking-wider text-slate-400">
                        Leading Team
                      </p>
                      <p className="mt-1 text-lg font-bold text-white truncate">
                        {activeLot.leadingTeamName
                          ? `${activeLot.leadingTeamName}`
                          : 'No bids placed yet'}
                      </p>
                      {activeLot.leadingTeamId && (
                        <p className="font-mono text-xs text-slate-400">
                          {activeLot.leadingTeamId} {isLeading ? '• YOU ARE LEADING' : ''}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Controls: Hidden in Spectator Mode or 2-Problem Cap Lockout */}
                {!isSpectator ? (
                  <div className="pt-2 border-t border-slate-800 flex flex-col gap-3 sm:flex-row">
                    <button
                      onClick={handlePlaceBid}
                      disabled={!canPlaceBid}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-4 text-base font-extrabold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                    >
                      <Gavel className="h-5 w-5" />
                      {isLeading
                        ? 'You Hold Highest Bid'
                        : availableBudget < nextBidAmount
                        ? `Insufficient Budget (Need ${nextBidAmount.toLocaleString()})`
                        : `Bid ${nextBidAmount.toLocaleString()}`}
                    </button>

                    <button
                      onClick={handleIgnoreLot}
                      disabled={isLeading || actionBusy}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-5 py-4 text-sm font-bold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <SkipForward className="h-4 w-4" />
                      Ignore (Free Pass)
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-center text-xs font-medium text-slate-400">
                    {isCappedOut
                      ? 'You have won 2 problems. Viewing auction in permanent Spectator Mode.'
                      : 'You ignored this problem. Read-only Spectator Mode until the next lot goes LIVE.'}
                  </div>
                )}
              </>
            ) : (
              <div className="flex min-h-[280px] flex-col items-center justify-center text-center p-6">
                <Timer className="h-10 w-10 text-slate-600 mb-3" />
                <h2 className="text-lg font-bold text-slate-200">Waiting for Next Problem Lot</h2>
                <p className="mt-1 max-w-sm text-sm text-slate-400">
                  The Master Admin will push the next problem statement live shortly. Your wallet and won problems update automatically.
                </p>
              </div>
            )}
          </section>

          {/* Right Column: Live Bid History + Won Problems Summary */}
          <div className="lg:col-span-5 space-y-6">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3">
                Live Bid History Feed
              </h2>
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {bidHistory.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    {activeLot ? 'No bids on this lot yet.' : 'No active lot.'}
                  </p>
                ) : (
                  bidHistory.map((b) => (
                    <div
                      key={b._id || `${b.teamId}-${b.amount}`}
                      className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs ${
                        b.teamId === team?.teamId
                          ? 'border-cyan-500/40 bg-cyan-500/10'
                          : 'border-slate-800 bg-slate-950/80'
                      }`}
                    >
                      <span className="text-slate-200">
                        <strong className="text-white">{b.teamName}</strong>{' '}
                        <span className="font-mono text-slate-400">({b.teamId})</span> bid
                      </span>
                      <span className="font-mono text-sm font-bold tabular-nums text-cyan-300">
                        {b.amount.toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3">
                Your Won Problems ({wonCount} / {maxWon})
              </h2>
              {wonCount === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No problem statements won yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {team.wonProblems.map((wp) => (
                    <div
                      key={wp._id || wp.problemId}
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono text-xs font-bold text-emerald-300">
                          {wp.problemId}
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          Won for {(wp.winningBid || 0).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">{wp.statement}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
