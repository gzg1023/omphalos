<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ values: Array<{ label: string; value: number }>; max?: number }>();

const palette = ['#0071e3', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];
const radius = 92;
const cx = 170;
const cy = 160;

const angle = (index: number) => -Math.PI / 2 + (index * Math.PI * 2) / props.values.length;
const coords = (index: number, distance: number) => ({
  x: cx + Math.cos(angle(index)) * distance,
  y: cy + Math.sin(angle(index)) * distance,
});
const point = (index: number, distance: number) => {
  const { x, y } = coords(index, distance);
  return `${x},${y}`;
};

const maxVal = computed(() => props.max ?? 5);
const grid = computed(() =>
  Array.from({ length: 5 }, (_, level) =>
    props.values.map((_, index) => point(index, (radius * (level + 1)) / 5)).join(' '),
  ),
);

const dataPoints = computed(() =>
  props.values.map((item, index) => {
    const ratio = Math.max(0, Math.min(item.value / maxVal.value, 1));
    return {
      ...coords(index, radius * ratio),
      color: palette[index % palette.length]!,
      labelPos: coords(index, radius + 16),
      label: item.label,
      value: item.value,
      angle: angle(index),
    };
  }),
);

const sectors = computed(() => {
  const pts = dataPoints.value;
  if (pts.length < 3) return [];
  return pts.map((p, idx) => {
    const next = pts[(idx + 1) % pts.length]!;
    return {
      points: `${cx},${cy} ${p.x},${p.y} ${next.x},${next.y}`,
      color: p.color,
    };
  });
});

const shape = computed(() => dataPoints.value.map((p) => `${p.x},${p.y}`).join(' '));
</script>

<template>
  <svg viewBox="0 0 340 320" role="img" :aria-label="values.map(item => `${item.label} ${item.value} / ${max ?? 5}`).join('，')">
    <defs>
      <linearGradient id="radar-stroke-grad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0071e3" />
        <stop offset="35%" stop-color="#10b981" />
        <stop offset="70%" stop-color="#8b5cf6" />
        <stop offset="100%" stop-color="#ec4899" />
      </linearGradient>
    </defs>
    <polygon v-for="(points, index) in grid" :key="index" :points="points" fill="none" stroke="#e5e7eb" stroke-width="1" />
    <line
      v-for="(item, index) in values"
      :key="item.label"
      :x1="cx"
      :y1="cy"
      :x2="coords(index, radius).x"
      :y2="coords(index, radius).y"
      stroke="#e5e7eb"
    />
    <polygon
      v-for="(sector, idx) in sectors"
      :key="idx"
      :points="sector.points"
      :fill="sector.color"
      fill-opacity="0.18"
    />
    <polygon
      :points="shape"
      fill="none"
      stroke="url(#radar-stroke-grad)"
      stroke-width="2.5"
      stroke-linejoin="round"
    />
    <circle
      v-for="pt in dataPoints"
      :key="pt.label"
      :cx="pt.x"
      :cy="pt.y"
      r="4.5"
      :fill="pt.color"
      stroke="#ffffff"
      stroke-width="1.5"
    />
    <text
      v-for="pt in dataPoints"
      :key="`lbl-${pt.label}`"
      :x="pt.labelPos.x"
      :y="pt.labelPos.y"
      :text-anchor="Math.cos(pt.angle) > 0.2 ? 'start' : Math.cos(pt.angle) < -0.2 ? 'end' : 'middle'"
      dominant-baseline="middle"
      fill="#48484a"
      font-size="12"
      font-weight="500"
    >{{ pt.label }}</text>
  </svg>
</template>
