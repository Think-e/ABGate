import * as THREE from 'three'
import { Engine } from './core/Engine'
import { eventBus } from './core/EventSystem'
import { input } from './core/InputManager'

// TODO: 验证用，后续移除
eventBus.on('input:keyDown', ({ code }) => console.log('按下:', code))
eventBus.on('input:keyUp', ({ code }) => console.log('松开:', code))

const engine = Engine.getInstance()
const scene = engine.getScene()
scene.background = new THREE.Color(0x87ceeb)

const geometry = new THREE.BoxGeometry(1, 1, 1)
const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
const cube = new THREE.Mesh(geometry, material)
scene.add(cube)

const wireframe = new THREE.LineSegments(
  new THREE.EdgesGeometry(geometry),
  new THREE.LineBasicMaterial({ color: 0xffffff }),
)
cube.add(wireframe)

const ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
scene.add(ambientLight)

const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
directionalLight.position.set(5, 10, 7)
scene.add(directionalLight)

const gridHelper = new THREE.GridHelper(10, 10)
scene.add(gridHelper)

engine.onUpdate((deltaTime) => {
  cube.rotation.x += deltaTime * 0.5
  cube.rotation.y += deltaTime * 1.0
})
input.init()
engine.start()
