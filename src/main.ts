// main.ts —— three.js 渲染管线验证
// 作用：跑通“场景-相机-渲染器-动画循环”这条最核心的链路

import * as THREE from 'three'

// ---------- 1. 基础三件套 ----------
// 场景：所有 3D 对象的容器
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x87ceeb) // 天蓝色，之后换成天空盒

// 透视相机：fov 75 度，宽高比，近/远裁剪面
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000)
camera.position.set(0, 2, 5) // 稍微抬高一点，比正对原点更有空间感
camera.lookAt(0, 0, 0)

// 渲染器：开启抗锯齿
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)) // 限制像素比，高分屏省性能
document.body.appendChild(renderer.domElement)

// ---------- 2. 立方体 ----------
// BoxGeometry：几何体（形状）
const geometry = new THREE.BoxGeometry(1, 1, 1)
// MeshStandardMaterial：受光照影响的材质（比 MeshBasicMaterial 更真实）
const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
const cube = new THREE.Mesh(geometry, material)
scene.add(cube)

// 加一条线框方便观察旋转（后续会删掉）
const wireframe = new THREE.LineSegments(
  new THREE.EdgesGeometry(geometry),
  new THREE.LineBasicMaterial({ color: 0xffffff }),
)
cube.add(wireframe)

// ---------- 3. 光照 ----------
// 环境光：均匀照亮所有面，避免背光面全黑
const ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
scene.add(ambientLight)

// 平行光：模拟太阳，之后做昼夜系统就是动它
const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
directionalLight.position.set(5, 10, 7)
scene.add(directionalLight)

// ---------- 4. 地面网格（辅助定位，后续会删掉） ----------
const gridHelper = new THREE.GridHelper(10, 10)
scene.add(gridHelper)

// ---------- 5. 窗口自适应 ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

// ---------- 6. 动画循环 ----------
// 这是整个游戏的心脏：requestAnimationFrame 驱动，每帧调用
const clock = new THREE.Clock()

function animate() {
  // 请求下一帧，形成循环
  requestAnimationFrame(animate)

  // deltaTime：本帧与上一帧的时间差（秒）
  // 用它乘运动量，保证不同刷新率（60Hz/144Hz）下速度一致
  const deltaTime = clock.getDelta()

  // 旋转立方体
  cube.rotation.x += deltaTime * 0.5
  cube.rotation.y += deltaTime * 1.0

  // 渲染场景
  renderer.render(scene, camera)
}

animate()
