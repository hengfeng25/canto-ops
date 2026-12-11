import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Coins, Copy, Dices, MessageSquarePlus, RefreshCw, Shuffle, Sparkles } from 'lucide-react';
import { GlassCard } from '@renderer/components/GlassCard';
import { CantoSegmented } from '@renderer/components/UiPrimitives';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

type ToolTab = 'fortune' | 'topic' | 'decide';

interface FortuneItem {
  rankZh: string;
  rankEn: string;
  tone: string;
  textZh: string;
  textEn: string;
  tipZh: string;
  tipEn: string;
}

const FORTUNES: FortuneItem[] = [
  {
    rankZh: '大吉',
    rankEn: 'Prime Fortune',
    tone: 'var(--accent-gold)',
    textZh: '灵感在线，今天聊什么都能顺着话头聊开花，连发三条都不会冷场。',
    textEn: 'Sharp focus and smooth rhythm today — every thread lands naturally.',
    tipZh: '宜：发张新收藏的表情包 · 忌：熬夜太晚',
    tipEn: 'Good for: sending a fresh sticker · Skip: overthinking',
  },
  {
    rankZh: '上吉',
    rankEn: 'Bright Omen',
    tone: 'var(--accent-emerald)',
    textZh: '链路清澈、心境松弛，适合分享一件今天刚发现的小乐子。',
    textEn: 'Clear links and calm pace. Great moment to share a small discovery.',
    tipZh: '宜：喝口热的、随手唠两句 · 忌：硬找严肃话题',
    tipEn: 'Good for: casual check-in · Skip: stiff formalities',
  },
  {
    rankZh: '中吉',
    rankEn: 'Steady Flow',
    tone: 'var(--accent-periwinkle)',
    textZh: '平平稳稳的一天，反而最容易聊出意想不到的梗。',
    textEn: 'A steady, unhurried stretch where unexpected jokes land best.',
    tipZh: '宜：发段语音或点首歌 · 忌：消息刷太密',
    tipEn: 'Good for: sharing a track or voice note · Skip: rushing',
  },
  {
    rankZh: '小吉',
    rankEn: 'Quiet Spark',
    tone: 'var(--accent-cyan)',
    textZh: '稍微有点犯懒的气氛，适合丢一个轻松的选择题过去。',
    textEn: 'Slightly cozy energy — toss a lighthearted either/or question.',
    tipZh: '宜：问问晚饭吃什么 · 忌：长篇大论',
    tipEn: 'Good for: dinner poll · Skip: walls of text',
  },
  {
    rankZh: '妙签',
    rankEn: 'Wildcard',
    tone: 'var(--accent-amber)',
    textZh: '今日触发隐藏彩蛋运势：主动开一个脑洞话题会有惊喜回复。',
    textEn: 'Hidden wildcard rolled: spark a playful hypothetical for a fun reply.',
    tipZh: '宜：开个小脑洞 · 忌：按部就班',
    tipEn: 'Good for: wild hypotheticals · Skip: routine scripts',
  },
];

const TOPICS_ZH = [
  '如果今天可以瞬间瞬移到一个地方待两小时，你想去哪？',
  '刚刚突然好奇，你最近单曲循环最多的是哪一首？',
  '今晚如果不用考虑热量和预算，最想吃点什么？',
  '最近有没有刷到什么离谱但好笑的东西，分享一下呗',
  '突然想到一个问题：猫派、狗派还是电子宠物派？',
  '如果给你一个完全不用做正事的下午，你会怎么安排？',
  '刚看了眼时间，你现在电量还剩百分之多少？',
  '给今天打个 1 到 10 分，你现在想给几分？',
  '有没有那种明明很普通但你百吃不腻的零食？',
  '要是现在突然下大雨，你会选择窝着听雨还是出门踩水？',
];

const TOPICS_EN = [
  'If you could teleport anywhere for two hours right now, where would you go?',
  'Which track has been stuck on repeat for you this week?',
  'Zero budget or calorie limits tonight — what is on the table?',
  'What is the funniest or oddest thing you scrolled past today?',
  'Quick battery check: what percentage is your energy at right now?',
  'Rate today from 1 to 10 so far — what boosted or drained it?',
  'If an afternoon suddenly cleared out with zero chores, what is the move?',
  'What ordinary snack never gets old no matter how many times you have it?',
];

interface FunToolboxProps {
  lang: Lang;
  compact?: boolean;
  onInsertText?: (text: string) => void;
  onToast?: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const FunToolbox: React.FC<FunToolboxProps> = ({ lang, compact = false, onInsertText, onToast }) => {
  const zh = lang === 'zh-CN';
  const [tab, setTab] = useState<ToolTab>('fortune');
  const [fortuneIdx, setFortuneIdx] = useState(0);
  const [fortuneKey, setFortuneKey] = useState(0);

  const topics = zh ? TOPICS_ZH : TOPICS_EN;
  const [topicIdx, setTopicIdx] = useState(0);
  const [topicKey, setTopicKey] = useState(0);

  const [choicesRaw, setChoicesRaw] = useState(
    zh ? '火锅\n烤肉\n日料拉面\n轻食沙拉\n点杯奶茶算了' : 'Ramen\nTacos\nSushi\nPizza\nBubble Tea',
  );
  const [decision, setDecision] = useState<string | null>(null);
  const [diceResult, setDiceResult] = useState<{ label: string; value: string } | null>(null);
  const [spinning, setSpinning] = useState(false);

  const rollFortune = () => {
    playUiSound('roll');
    let next = Math.floor(Math.random() * FORTUNES.length);
    if (next === fortuneIdx && FORTUNES.length > 1) next = (next + 1) % FORTUNES.length;
    setFortuneIdx(next);
    setFortuneKey((k) => k + 1);
  };

  const rollTopic = () => {
    playUiSound('roll');
    let next = Math.floor(Math.random() * topics.length);
    if (next === topicIdx && topics.length > 1) next = (next + 1) % topics.length;
    setTopicIdx(next);
    setTopicKey((k) => k + 1);
  };

  const spinDecision = () => {
    const list = choicesRaw
      .split(/[\n,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length === 0) return;
    playUiSound('roll');
    setSpinning(true);
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
      setDecision(list[Math.floor(Math.random() * list.length)]);
      if (ticks >= 10) {
        clearInterval(timer);
        setSpinning(false);
        playUiSound('success');
      }
    }, 55);
  };

  const rollDice = (sides: number) => {
    playUiSound('roll');
    const val = Math.floor(Math.random() * sides) + 1;
    setDiceResult({ label: `D${sides}`, value: String(val) });
  };

  const flipCoin = () => {
    playUiSound('roll');
    const heads = Math.random() < 0.5;
    setDiceResult({
      label: zh ? '硬币' : 'Coin',
      value: heads ? (zh ? '正面 (Go!)' : 'Heads') : zh ? '反面 (Pass)' : 'Tails',
    });
  };

  const emitText = (txt: string) => {
    playUiSound('tick');
    if (onInsertText) {
      onInsertText(txt);
      onToast?.('info', zh ? '已填入消息输入框' : 'Inserted into composer');
    } else {
      void navigator.clipboard?.writeText(txt);
      onToast?.('success', zh ? '已复制到剪贴板' : 'Copied to clipboard');
    }
  };

  const fortune = FORTUNES[fortuneIdx];
  const topic = topics[topicIdx];

  return (
    <GlassCard
      title={zh ? '灵感与趣味工具盒' : 'Spark & Play Toolbox'}
      subtitle={zh ? '签筒 · 破冰话题 · 纠结终结器 · 骰子硬币' : 'Fortune · Topic sparks · Decision spinner · Dice'}
      rightSlot={
        <CantoSegmented<ToolTab>
          groupId={compact ? 'fun-compact' : 'fun-main'}
          value={tab}
          onChange={(v) => {
            playUiSound('tick');
            setTab(v);
          }}
          options={[
            { value: 'fortune', label: zh ? '签筒' : 'Fortune' },
            { value: 'topic', label: zh ? '话题' : 'Topics' },
            { value: 'decide', label: zh ? '决断' : 'Decide' },
          ]}
        />
      }
    >
      <AnimatePresence mode="wait">
        {tab === 'fortune' && (
          <motion.div
            key={`f-${fortuneKey}`}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-serif-brand text-lg font-semibold tracking-wide"
                  style={{ color: fortune.tone }}
                >
                  {zh ? fortune.rankZh : fortune.rankEn}
                </span>
                <Sparkles className="h-4 w-4" style={{ color: fortune.tone }} />
              </div>
              <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                {zh ? fortune.textZh : fortune.textEn}
              </p>
              <div className="mt-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? fortune.tipZh : fortune.tipEn}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={rollFortune}
                className="btn-canto-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{zh ? '再抽一签' : 'Draw Again'}</span>
              </button>
              <button
                type="button"
                onClick={() => emitText(zh ? `刚抽了个今日签「${fortune.rankZh}」：${fortune.textZh}` : `Rolled "${fortune.rankEn}": ${fortune.textEn}`)}
                className="btn-canto-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                {onInsertText ? <MessageSquarePlus className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{onInsertText ? (zh ? '填入输入框' : 'Use in Message') : zh ? '复制文案' : 'Copy'}</span>
              </button>
            </div>
          </motion.div>
        )}

        {tab === 'topic' && (
          <motion.div
            key={`t-${topicKey}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            <div
              className="rounded-xl border p-4 text-xs leading-relaxed"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              “{topic}”
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={rollTopic}
                className="btn-canto-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>{zh ? '换个话题' : 'Next Spark'}</span>
              </button>
              <button
                type="button"
                onClick={() => emitText(topic)}
                className="btn-canto-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                {onInsertText ? <MessageSquarePlus className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{onInsertText ? (zh ? '一键填入发送' : 'Insert to Chat') : zh ? '复制话题' : 'Copy'}</span>
              </button>
            </div>
          </motion.div>
        )}

        {tab === 'decide' && (
          <motion.div
            key="decide"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            <textarea
              rows={compact ? 2 : 3}
              value={choicesRaw}
              onChange={(e) => setChoicesRaw(e.target.value)}
              placeholder={zh ? '每行或逗号分隔候选项...' : 'One option per line or comma-separated...'}
              className="canto-input w-full rounded-xl p-2.5 text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={spinning}
                onClick={spinDecision}
                className="btn-canto-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Dices className="h-3.5 w-3.5" />
                <span>{spinning ? (zh ? '抽取中...' : 'Rolling...') : zh ? '帮我选一个' : 'Pick One'}</span>
              </button>
              <button
                type="button"
                onClick={() => rollDice(6)}
                className="btn-canto-secondary rounded-xl px-3 py-2 font-mono-ui text-xs cursor-pointer"
              >
                D6
              </button>
              <button
                type="button"
                onClick={() => rollDice(20)}
                className="btn-canto-secondary rounded-xl px-3 py-2 font-mono-ui text-xs cursor-pointer"
              >
                D20
              </button>
              <button
                type="button"
                onClick={flipCoin}
                className="btn-canto-secondary inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs cursor-pointer"
              >
                <Coins className="h-3.5 w-3.5" />
                <span>{zh ? '抛硬币' : 'Coin'}</span>
              </button>
            </div>
            {(decision || diceResult) && (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                style={{ borderColor: 'var(--border-accent)', background: 'rgba(232, 179, 102, 0.1)' }}
              >
                <div className="flex items-center gap-2">
                  <span className="opacity-65">{zh ? '结果' : 'Result'}:</span>
                  <span className="font-mono-ui text-sm font-semibold" style={{ color: 'var(--accent-gold)' }}>
                    {decision ?? `${diceResult?.label} → ${diceResult?.value}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    emitText(
                      decision
                        ? zh
                          ? `刚才抽签决定选「${decision}」`
                          : `Spinner picked: ${decision}`
                        : `${diceResult?.label} → ${diceResult?.value}`,
                    )
                  }
                  className="btn-canto-ghost rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer"
                  style={{ color: 'var(--accent-gold)' }}
                >
                  {onInsertText ? (zh ? '填入' : 'Insert') : zh ? '复制' : 'Copy'}
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </GlassCard>
  );
};
