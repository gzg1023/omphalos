<template>
  <div class="demo-ribbon" aria-label="Demo">
    <span>Demo</span>
  </div>
</template>

<style scoped>
.demo-ribbon {
  position: fixed;
  top: 0;
  right: 0;
  width: 112px;
  height: 112px;
  overflow: hidden;
  pointer-events: none;
  z-index: 40;
}
.demo-ribbon span {
  position: absolute;
  top: 22px;
  right: -42px;
  width: 160px;
  padding: 8px 0;
  transform: rotate(45deg);
  background: #315efb;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
}
</style>
