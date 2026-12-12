import { useMemo, useState } from 'react';
import { Maximize2, Minimize2, Trophy, ZoomIn, ZoomOut } from 'lucide-react';
import {
  getPlayerDisplayName,
  getRoundLabel,
} from '../../services/tournament';
import type { Tournament, TournamentMatch } from '../../types/database';

interface TournamentBracketPageProps {
  tournament: Tournament;
  matches: TournamentMatch[];
  onSelectMatch: (matchId: string) => void;
  onOpenProfile: (userId: string) => void;
}

// Fixed geometry for crisp symmetric 32-player binary bracket (8 leaves per side)
const CARD_W = 196;
const CARD_H = 88;
const FINAL_W = 212;
const FINAL_H = 122;
const COL_GAP = 32;
const UNIT_H = 114;
const TOP_PAD = 42;
const TREE_BODY_H = 8 * UNIT_H; // 912px
const CANVAS_H = TOP_PAD + TREE_BODY_H + 24;

// 9 horizontal columns:
// 0: R32 Left | 1: R16 Left | 2: QF Left | 3: SF Left | 4: FINAL (center) | 5: SF Right | 6: QF Right | 7: R16 Right | 8: R32 Right
const COL_X = [
  16,
  16 + (CARD_W + COL_GAP) * 1,
  16 + (CARD_W + COL_GAP) * 2,
  16 + (CARD_W + COL_GAP) * 3,
  16 + (CARD_W + COL_GAP) * 4,
  16 + (CARD_W + COL_GAP) * 4 + FINAL_W + COL_GAP,
  16 + (CARD_W + COL_GAP) * 4 + FINAL_W + COL_GAP + (CARD_W + COL_GAP) * 1,
  16 + (CARD_W + COL_GAP) * 4 + FINAL_W + COL_GAP + (CARD_W + COL_GAP) * 2,
  16 + (CARD_W + COL_GAP) * 4 + FINAL_W + COL_GAP + (CARD_W + COL_GAP) * 3,
];
const CANVAS_W = COL_X[8] + CARD_W + 16;

function getSlotCenterY(round: number, indexZeroBased: number): number {
  const span = Math.pow(2, round - 1);
  return TOP_PAD + (indexZeroBased * span + span / 2) * UNIT_H;
}

function getAggregateScores(match: TournamentMatch): {
  hasScores: boolean;
  p1: number | null;
  p2: number | null;
} {
  const hasLeg1 =
    match.leg1_player1_score !== null && match.leg1_player2_score !== null;
  const hasLeg2 =
    match.leg2_player1_score !== null && match.leg2_player2_score !== null;

  if (!hasLeg1 && !hasLeg2) {
    return { hasScores: false, p1: null, p2: null };
  }
  const p1 = (match.leg1_player1_score ?? 0) + (match.leg2_player1_score ?? 0);
  const p2 = (match.leg1_player2_score ?? 0) + (match.leg2_player2_score ?? 0);
  return { hasScores: true, p1, p2 };
}

interface PositionedNode {
  match: TournamentMatch;
  x: number;
  centerY: number;
  width: number;
  height: number;
}

function BracketMatchNode({
  match,
  isFinal,
  onSelectMatch,
}: {
  match: TournamentMatch;
  isFinal?: boolean;
  onSelectMatch: (matchId: string) => void;
}) {
  const agg = getAggregateScores(match);
  const p1Won = Boolean(match.winner_id && match.winner_id === match.player1_id);
  const p2Won = Boolean(match.winner_id && match.winner_id === match.player2_id);
  const p1Eliminated = Boolean(match.winner_id && !p1Won);
  const p2Eliminated = Boolean(match.winner_id && !p2Won);

  const p1Label = match.player1 ? getPlayerDisplayName(match.player1) : 'TBD';
  const p2Label = match.player2 ? getPlayerDisplayName(match.player2) : 'TBD';

  return (
    <button
      type="button"
      onClick={() => onSelectMatch(match.id)}
      className={`w-full h-full text-left rounded-xl border transition-colors flex flex-col justify-between p-2.5 ${
        isFinal
          ? 'bg-white border-[#1B4332]/40 shadow-[0_4px_14px_rgba(27,67,50,0.1)] hover:border-[#1B4332]'
          : match.winner_id
            ? 'bg-white border-[#1B4332]/25 hover:border-[#1B4332]'
            : 'bg-white border-black/[0.1] hover:border-[#1B4332]/50'
      }`}
    >
      <div className="flex items-center justify-between gap-1 text-[10px] font-semibold text-[#6B7280]">
        <span>
          {isFinal ? 'FINAL' : `M${match.match_number}`}
          {match.scheduled_day ? ` · Day ${match.scheduled_day}` : ''}
        </span>
        {match.status === 'walkover' ? (
          <span className="text-[#1B4332]">WO</span>
        ) : match.winner_id ? (
          <span className="text-[#1B4332]">Confirmed</span>
        ) : match.status === 'leg1_completed' ? (
          <span className="text-[#2D6A4F]">Leg 1</span>
        ) : null}
      </div>

      <div className="space-y-1">
        <div
          className={`flex items-center justify-between gap-2 text-xs px-1.5 py-0.5 rounded ${
            p1Won
              ? 'bg-[#F4F7F5] font-bold text-[#1B4332]'
              : p1Eliminated
                ? 'text-[#9CA3AF]'
                : 'font-medium text-[#111827]'
          }`}
        >
          <span className="truncate">{p1Label}</span>
          <span className="tabular-nums shrink-0">
            {agg.hasScores && agg.p1 !== null ? agg.p1 : '–'}
          </span>
        </div>

        <div
          className={`flex items-center justify-between gap-2 text-xs px-1.5 py-0.5 rounded ${
            p2Won
              ? 'bg-[#F4F7F5] font-bold text-[#1B4332]'
              : p2Eliminated
                ? 'text-[#9CA3AF]'
                : 'font-medium text-[#111827]'
          }`}
        >
          <span className="truncate">{p2Label}</span>
          <span className="tabular-nums shrink-0">
            {agg.hasScores && agg.p2 !== null ? agg.p2 : '–'}
          </span>
        </div>
      </div>

      {isFinal && (
        <div className="pt-1 border-t border-black/[0.06] flex items-center justify-between text-[10px] font-semibold text-[#1B4332]">
          <span className="inline-flex items-center gap-1">
            <Trophy className="w-3 h-3" />
            <span>
              {match.winner
                ? `Champion: ${getPlayerDisplayName(match.winner)}`
                : 'Champion TBD'}
            </span>
          </span>
        </div>
      )}
    </button>
  );
}

export function TournamentBracketPage({
  tournament,
  matches,
  onSelectMatch,
  onOpenProfile,
}: TournamentBracketPageProps) {
  const [zoom, setZoom] = useState<number>(0.85);
  const [viewMode, setViewMode] = useState<'tree' | 'rounds'>('tree');
  const [focusedRound, setFocusedRound] = useState<number>(1);
  const [expanded, setExpanded] = useState(false);

  const matchById = useMemo(() => {
    const map = new Map<string, TournamentMatch>();
    for (const m of matches) map.set(m.id, m);
    return map;
  }, [matches]);

  const positionedNodes = useMemo<PositionedNode[]>(() => {
    const nodes: PositionedNode[] = [];
    for (const m of matches) {
      if (m.round_number === 5) {
        nodes.push({
          match: m,
          x: COL_X[4],
          centerY: getSlotCenterY(4, 0),
          width: FINAL_W,
          height: FINAL_H,
        });
        continue;
      }

      const halfCounts: Record<number, number> = {
        1: 8,
        2: 4,
        3: 2,
        4: 1,
      };
      const half = halfCounts[m.round_number] ?? 1;
      const isLeft = m.match_number <= half;
      const sideIndex = isLeft ? m.match_number - 1 : m.match_number - half - 1;

      const colIndex = isLeft ? m.round_number - 1 : 9 - m.round_number;
      nodes.push({
        match: m,
        x: COL_X[colIndex],
        centerY: getSlotCenterY(m.round_number, sideIndex),
        width: CARD_W,
        height: CARD_H,
      });
    }
    return nodes;
  }, [matches]);

  const nodeByMatchId = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const n of positionedNodes) map.set(n.match.id, n);
    return map;
  }, [positionedNodes]);

  if (!tournament.draw_completed || matches.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-[#1B4332]/15 p-8 text-center space-y-2">
        <div className="w-11 h-11 rounded-xl bg-[#F4F7F5] text-[#1B4332] flex items-center justify-center mx-auto">
          <Trophy className="w-5 h-5" />
        </div>
        <h2 className="font-display text-base font-bold text-[#111827]">
          Knockout Bracket Not Drawn Yet
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Once 32 active players are registered and authorized staff start the
          random draw, all 31 matchups across the left and right bracket sides
          will appear here.
        </p>
      </div>
    );
  }

  const columnHeaders = [
    { x: COL_X[0], w: CARD_W, label: 'Round of 32' },
    { x: COL_X[1], w: CARD_W, label: 'Round of 16' },
    { x: COL_X[2], w: CARD_W, label: 'Quarter-Finals' },
    { x: COL_X[3], w: CARD_W, label: 'Semi-Final' },
    { x: COL_X[4], w: FINAL_W, label: 'Final' },
    { x: COL_X[5], w: CARD_W, label: 'Semi-Final' },
    { x: COL_X[6], w: CARD_W, label: 'Quarter-Finals' },
    { x: COL_X[7], w: CARD_W, label: 'Round of 16' },
    { x: COL_X[8], w: CARD_W, label: 'Round of 32' },
  ];

  const roundMatches = matches
    .filter((m) => m.round_number === focusedRound)
    .sort((a, b) => a.match_number - b.match_number);

  const treeContent = (
    <div className="space-y-3">
      {/* Bracket Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="inline-flex rounded-xl bg-[#F4F7F5] p-1 border border-[#1B4332]/10">
          <button
            type="button"
            onClick={() => setViewMode('tree')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === 'tree'
                ? 'bg-[#1B4332] text-white'
                : 'text-[#374151] hover:text-[#111827]'
            }`}
          >
            Full Bracket Tree
          </button>
          <button
            type="button"
            onClick={() => setViewMode('rounds')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === 'rounds'
                ? 'bg-[#1B4332] text-white'
                : 'text-[#374151] hover:text-[#111827]'
            }`}
          >
            By Round
          </button>
        </div>

        {viewMode === 'tree' && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))
              }
              aria-label="Zoom out bracket"
              className="min-h-[34px] min-w-[34px] rounded-lg border border-black/[0.1] bg-white hover:bg-[#F4F7F5] text-[#374151] flex items-center justify-center"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="min-w-[44px] text-center text-xs font-semibold text-[#111827] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(1.25, Number((z + 0.15).toFixed(2))))
              }
              aria-label="Zoom in bracket"
              className="min-h-[34px] min-w-[34px] rounded-lg border border-black/[0.1] bg-white hover:bg-[#F4F7F5] text-[#374151] flex items-center justify-center"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-label={expanded ? 'Exit expanded view' : 'Expand bracket'}
              className="min-h-[34px] px-2.5 rounded-lg border border-black/[0.1] bg-white hover:bg-[#F4F7F5] text-xs font-semibold text-[#1B4332] inline-flex items-center gap-1"
            >
              {expanded ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Close</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Expand</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {viewMode === 'tree' ? (
        <div
          className={`bg-[#F4F7F5] rounded-2xl border border-[#1B4332]/15 overflow-auto touch-pan-x touch-pan-y ${
            expanded ? 'flex-1 h-full' : 'max-h-[72dvh]'
          }`}
        >
          <div
            style={{
              width: `${CANVAS_W * zoom}px`,
              height: `${CANVAS_H * zoom}px`,
              position: 'relative',
            }}
          >
            <div
              style={{
                width: `${CANVAS_W}px`,
                height: `${CANVAS_H}px`,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
                position: 'relative',
              }}
            >
              {/* Column Labels */}
              {columnHeaders.map((col, idx) => (
                <div
                  key={`${col.label}-${idx}`}
                  style={{
                    position: 'absolute',
                    left: `${col.x}px`,
                    top: '12px',
                    width: `${col.w}px`,
                  }}
                  className={`text-center text-[11px] font-display font-bold uppercase tracking-wider ${
                    idx === 4 ? 'text-[#1B4332]' : 'text-[#4B5563]'
                  }`}
                >
                  {col.label}
                </div>
              ))}

              {/* Orthogonal SVG Connecting Lines */}
              <svg
                width={CANVAS_W}
                height={CANVAS_H}
                className="absolute inset-0 pointer-events-none"
              >
                {positionedNodes.map((node) => {
                  if (!node.match.next_match_id) return null;
                  const target = nodeByMatchId.get(node.match.next_match_id);
                  if (!target) return null;

                  const isLeftBranch = node.x < target.x;
                  const startX = isLeftBranch
                    ? node.x + node.width
                    : node.x;
                  const endX = isLeftBranch
                    ? target.x
                    : target.x + target.width;
                  const midX = (startX + endX) / 2;
                  const y1 = node.centerY;
                  const y2 = target.centerY;
                  const advanced = Boolean(node.match.winner_id);

                  return (
                    <path
                      key={`link-${node.match.id}`}
                      d={`M ${startX} ${y1} H ${midX} V ${y2} H ${endX}`}
                      fill="none"
                      stroke={advanced ? '#1B4332' : '#CBD5E1'}
                      strokeWidth={advanced ? 2 : 1.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}
              </svg>

              {/* Match Nodes */}
              {positionedNodes.map((node) => (
                <div
                  key={node.match.id}
                  style={{
                    position: 'absolute',
                    left: `${node.x}px`,
                    top: `${node.centerY - node.height / 2}px`,
                    width: `${node.width}px`,
                    height: `${node.height}px`,
                  }}
                >
                  <BracketMatchNode
                    match={node.match}
                    isFinal={node.match.round_number === 5}
                    onSelectMatch={onSelectMatch}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Round Selector Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {[1, 2, 3, 4, 5].map((roundNum) => (
              <button
                key={roundNum}
                type="button"
                onClick={() => setFocusedRound(roundNum)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  focusedRound === roundNum
                    ? 'bg-[#1B4332] border-[#1B4332] text-white'
                    : 'bg-white border-black/[0.1] text-[#374151] hover:bg-[#F4F7F5]'
                }`}
              >
                {getRoundLabel(roundNum)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {roundMatches.map((m) => {
              const agg = getAggregateScores(m);
              const nextMatch = m.next_match_id
                ? matchById.get(m.next_match_id)
                : null;
              return (
                <div
                  key={m.id}
                  className="bg-white rounded-xl border border-black/[0.08] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#6B7280]">
                    <span>
                      {getRoundLabel(m.round_number)} · Match {m.match_number}
                      {m.bracket_side !== 'center'
                        ? ` · ${m.bracket_side === 'left' ? 'Left Side' : 'Right Side'}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectMatch(m.id)}
                      className="text-[#1B4332] hover:underline"
                    >
                      Open Match
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {[
                      {
                        id: m.player1_id,
                        profile: m.player1,
                        score: agg.p1,
                      },
                      {
                        id: m.player2_id,
                        profile: m.player2,
                        score: agg.p2,
                      },
                    ].map((slot, idx) => {
                      const isWinner =
                        Boolean(m.winner_id) && m.winner_id === slot.id;
                      const isLost = Boolean(m.winner_id) && !isWinner;
                      return (
                        <div
                          key={idx}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-sm ${
                            isWinner
                              ? 'bg-[#F4F7F5] font-bold text-[#1B4332]'
                              : isLost
                                ? 'text-[#9CA3AF]'
                                : 'bg-[#F8F9FA] font-medium text-[#111827]'
                          }`}
                        >
                          {slot.id && slot.profile ? (
                            <button
                              type="button"
                              onClick={() => onOpenProfile(slot.id!)}
                              className="truncate hover:underline text-left"
                            >
                              {getPlayerDisplayName(slot.profile)}
                            </button>
                          ) : (
                            <span>TBD</span>
                          )}
                          <span className="tabular-nums shrink-0">
                            {agg.hasScores && slot.score !== null
                              ? slot.score
                              : '–'}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {nextMatch && (
                    <p className="text-[11px] text-[#6B7280]">
                      Advances to {getRoundLabel(nextMatch.round_number)} Match{' '}
                      {nextMatch.match_number}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tournament.champion_user_id && tournament.champion_profile && (
        <div className="bg-white rounded-xl border border-[#1B4332]/25 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-4 h-4 text-[#1B4332]" />
            <span className="text-xs font-semibold text-[#1B4332]">
              Official Champion:
            </span>
            <button
              type="button"
              onClick={() => onOpenProfile(tournament.champion_user_id!)}
              className="font-display text-sm font-bold text-[#111827] hover:underline"
            >
              {getPlayerDisplayName(tournament.champion_profile)}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  if (expanded) {
    return (
      <div className="fixed vv-overlay z-50 bg-white flex flex-col p-3 md:p-5 overflow-hidden">
        <div className="flex items-center justify-between pb-2.5 border-b border-black/[0.08] mb-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#111827]">
              {tournament.title} — Knockout Bracket
            </h2>
            <p className="text-xs text-[#6B7280]">
              Scroll horizontally or zoom to inspect all 31 matchups.
            </p>
          </div>
        </div>
        <div className="flex-1 min-h-0 flex flex-col">{treeContent}</div>
      </div>
    );
  }

  return treeContent;
}
