/* 旁问 · 乙 原生 — a static macOS-flavoured sample.
   Everything is generated here so the ten screens share one set of parts. */

/* Phosphor Icons, regular weight (MIT, https://phosphoricons.com).
   Filled variants are used only inside the coloured sidebar tiles. */
const I = {
  bubble: '<path d="M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z"/>',
  plus: '<path d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"/>',
  search: '<path d="M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z"/>',
  compose: '<path d="M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L36.69,152A15.86,15.86,0,0,0,32,163.31V208a16,16,0,0,0,16,16H92.69A15.86,15.86,0,0,0,104,219.31L227.31,96a16,16,0,0,0,0-22.63ZM92.69,208H48V163.31l88-88L180.69,120ZM192,108.68,147.31,64l24-24L216,84.68Z"/>',
  sidebarLeft: '<path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,56H80V200H40ZM216,200H96V56H216V200Z"/>',
  sidebarRight: '<path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,56H80V200H40ZM216,200H96V56H216V200Z"/>',
  chevronDown: '<path d="M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z"/>',
  chevronRight: '<path d="M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z"/>',
  chevronLeft: '<path d="M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z"/>',
  updown: '<path d="M181.66,170.34a8,8,0,0,1,0,11.32l-48,48a8,8,0,0,1-11.32,0l-48-48a8,8,0,0,1,11.32-11.32L128,212.69l42.34-42.35A8,8,0,0,1,181.66,170.34Zm-96-84.68L128,43.31l42.34,42.35a8,8,0,0,0,11.32-11.32l-48-48a8,8,0,0,0-11.32,0l-48,48A8,8,0,0,0,85.66,85.66Z"/>',
  ellipsis: '<path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z"/>',
  gear: '<path d="M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm109.94-52.79a8,8,0,0,0-3.89-5.4l-29.83-17-.12-33.62a8,8,0,0,0-2.83-6.08,111.91,111.91,0,0,0-36.72-20.67,8,8,0,0,0-6.46.59L128,41.85,97.88,25a8,8,0,0,0-6.47-.6A112.1,112.1,0,0,0,54.73,45.15a8,8,0,0,0-2.83,6.07l-.15,33.65-29.83,17a8,8,0,0,0-3.89,5.4,106.47,106.47,0,0,0,0,41.56,8,8,0,0,0,3.89,5.4l29.83,17,.12,33.62a8,8,0,0,0,2.83,6.08,111.91,111.91,0,0,0,36.72,20.67,8,8,0,0,0,6.46-.59L128,214.15,158.12,231a7.91,7.91,0,0,0,3.9,1,8.09,8.09,0,0,0,2.57-.42,112.1,112.1,0,0,0,36.68-20.73,8,8,0,0,0,2.83-6.07l.15-33.65,29.83-17a8,8,0,0,0,3.89-5.4A106.47,106.47,0,0,0,237.94,107.21Zm-15,34.91-28.57,16.25a8,8,0,0,0-3,3c-.58,1-1.19,2.06-1.81,3.06a7.94,7.94,0,0,0-1.22,4.21l-.15,32.25a95.89,95.89,0,0,1-25.37,14.3L134,199.13a8,8,0,0,0-3.91-1h-.19c-1.21,0-2.43,0-3.64,0a8.08,8.08,0,0,0-4.1,1l-28.84,16.1A96,96,0,0,1,67.88,201l-.11-32.2a8,8,0,0,0-1.22-4.22c-.62-1-1.23-2-1.8-3.06a8.09,8.09,0,0,0-3-3.06l-28.6-16.29a90.49,90.49,0,0,1,0-28.26L61.67,97.63a8,8,0,0,0,3-3c.58-1,1.19-2.06,1.81-3.06a7.94,7.94,0,0,0,1.22-4.21l.15-32.25a95.89,95.89,0,0,1,25.37-14.3L122,56.87a8,8,0,0,0,4.1,1c1.21,0,2.43,0,3.64,0a8.08,8.08,0,0,0,4.1-1l28.84-16.1A96,96,0,0,1,188.12,55l.11,32.2a8,8,0,0,0,1.22,4.22c.62,1,1.23,2,1.8,3.06a8.09,8.09,0,0,0,3,3.06l28.6,16.29A90.49,90.49,0,0,1,222.9,142.12Z"/>',
  folder: '<path d="M216,72H130.67L102.93,51.2a16.12,16.12,0,0,0-9.6-3.2H40A16,16,0,0,0,24,64V200a16,16,0,0,0,16,16H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72Zm0,128H40V64H93.33L123.2,86.4A8,8,0,0,0,128,88h88Z"/>',
  doc: '<path d="M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z"/>',
  send: '<path d="M205.66,117.66a8,8,0,0,1-11.32,0L136,59.31V216a8,8,0,0,1-16,0V59.31L61.66,117.66a8,8,0,0,1-11.32-11.32l72-72a8,8,0,0,1,11.32,0l72,72A8,8,0,0,1,205.66,117.66Z"/>',
  stop: '<path d="M200,40H56A16,16,0,0,0,40,56V200a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm0,160H56V56H200V200Z"/>',
  paperclip: '<path d="M209.66,122.34a8,8,0,0,1,0,11.32l-82.05,82a56,56,0,0,1-79.2-79.21L147.67,35.73a40,40,0,1,1,56.61,56.55L105,193A24,24,0,1,1,71,159L154.3,74.38A8,8,0,1,1,165.7,85.6L82.39,170.31a8,8,0,1,0,11.27,11.36L192.93,81A24,24,0,1,0,159,47L59.76,147.68a40,40,0,1,0,56.53,56.62l82.06-82A8,8,0,0,1,209.66,122.34Z"/>',
  branch: '<path d="M232,64a32,32,0,1,0-40,31v17a8,8,0,0,1-8,8H96a23.84,23.84,0,0,0-8,1.38V95a32,32,0,1,0-16,0v66a32,32,0,1,0,16,0V144a8,8,0,0,1,8-8h88a24,24,0,0,0,24-24V95A32.06,32.06,0,0,0,232,64ZM64,64A16,16,0,1,1,80,80,16,16,0,0,1,64,64ZM96,192a16,16,0,1,1-16-16A16,16,0,0,1,96,192ZM200,80a16,16,0,1,1,16-16A16,16,0,0,1,200,80Z"/>',
  note: '<path d="M229.66,58.34l-32-32a8,8,0,0,0-11.32,0l-96,96A8,8,0,0,0,88,128v32a8,8,0,0,0,8,8h32a8,8,0,0,0,5.66-2.34l96-96A8,8,0,0,0,229.66,58.34ZM124.69,152H104V131.31l64-64L188.69,88ZM200,76.69,179.31,56,192,43.31,212.69,64ZM224,128v80a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32h80a8,8,0,0,1,0,16H48V208H208V128a8,8,0,0,1,16,0Z"/>',
  copy: '<path d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/>',
  bookmark: '<path d="M184,32H72A16,16,0,0,0,56,48V224a8,8,0,0,0,12.24,6.78L128,193.43l59.77,37.35A8,8,0,0,0,200,224V48A16,16,0,0,0,184,32Zm0,177.57-51.77-32.35a8,8,0,0,0-8.48,0L72,209.57V48H184Z"/>',
  link: '<path d="M165.66,90.34a8,8,0,0,1,0,11.32l-64,64a8,8,0,0,1-11.32-11.32l64-64A8,8,0,0,1,165.66,90.34ZM215.6,40.4a56,56,0,0,0-79.2,0L106.34,70.45a8,8,0,0,0,11.32,11.32l30.06-30a40,40,0,0,1,56.57,56.56l-30.07,30.06a8,8,0,0,0,11.31,11.32L215.6,119.6a56,56,0,0,0,0-79.2ZM138.34,174.22l-30.06,30.06a40,40,0,1,1-56.56-56.57l30.05-30.05a8,8,0,0,0-11.32-11.32L40.4,136.4a56,56,0,0,0,79.2,79.2l30.06-30.07a8,8,0,0,0-11.32-11.31Z"/>',
  trash: '<path d="M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z"/>',
  export: '<path d="M216,112v96a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V112A16,16,0,0,1,56,96H80a8,8,0,0,1,0,16H56v96H200V112H176a8,8,0,0,1,0-16h24A16,16,0,0,1,216,112ZM93.66,69.66,120,43.31V136a8,8,0,0,0,16,0V43.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,69.66Z"/>',
  restore: '<path d="M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z"/>',
  external: '<path d="M224,104a8,8,0,0,1-16,0V59.32l-66.33,66.34a8,8,0,0,1-11.32-11.32L196.68,48H152a8,8,0,0,1,0-16h64a8,8,0,0,1,8,8Zm-40,24a8,8,0,0,0-8,8v72H48V80h72a8,8,0,0,0,0-16H48A16,16,0,0,0,32,80V208a16,16,0,0,0,16,16H176a16,16,0,0,0,16-16V136A8,8,0,0,0,184,128Z"/>',
  sun: '<path d="M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-16,0a48,48,0,1,0-48,48A48.05,48.05,0,0,0,176,128ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z"/>',
  moon: '<path d="M233.54,142.23a8,8,0,0,0-8-2,88.08,88.08,0,0,1-109.8-109.8,8,8,0,0,0-10-10,104.84,104.84,0,0,0-52.91,37A104,104,0,0,0,136,224a103.09,103.09,0,0,0,62.52-20.88,104.84,104.84,0,0,0,37-52.91A8,8,0,0,0,233.54,142.23ZM188.9,190.34A88,88,0,0,1,65.66,67.11a89,89,0,0,1,31.4-26A106,106,0,0,0,96,56,104.11,104.11,0,0,0,200,160a106,106,0,0,0,14.92-1.06A89,89,0,0,1,188.9,190.34Z"/>',
  monitor: '<path d="M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Zm-48,48a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,224Z"/>',
  type: '<path d="M87.24,52.59a8,8,0,0,0-14.48,0l-64,136a8,8,0,1,0,14.48,6.81L39.9,160h80.2l16.66,35.4a8,8,0,1,0,14.48-6.81ZM47.43,144,80,74.79,112.57,144ZM200,96c-12.76,0-22.73,3.47-29.63,10.32a8,8,0,0,0,11.26,11.36c3.8-3.77,10-5.68,18.37-5.68,13.23,0,24,9,24,20v3.22A42.76,42.76,0,0,0,200,128c-22.06,0-40,16.15-40,36s17.94,36,40,36a42.73,42.73,0,0,0,24-7.25,8,8,0,0,0,16-.75V132C240,112.15,222.06,96,200,96Zm0,88c-13.23,0-24-9-24-20s10.77-20,24-20,24,9,24,20S213.23,184,200,184Z"/>',
  keyboard: '<path d="M224,48H32A16,16,0,0,0,16,64V192a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48Zm0,144H32V64H224V192Zm-16-64a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16H200A8,8,0,0,1,208,128Zm0-32a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16H200A8,8,0,0,1,208,96ZM72,160a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16h8A8,8,0,0,1,72,160Zm96,0a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,160Zm40,0a8,8,0,0,1-8,8h-8a8,8,0,0,1,0-16h8A8,8,0,0,1,208,160Z"/>',
  chart: '<path d="M224,200h-8V40a8,8,0,0,0-8-8H152a8,8,0,0,0-8,8V80H96a8,8,0,0,0-8,8v40H48a8,8,0,0,0-8,8v64H32a8,8,0,0,0,0,16H224a8,8,0,0,0,0-16ZM160,48h40V200H160ZM104,96h40V200H104ZM56,144H88v56H56Z"/>',
  drive: '<path d="M208,136H48a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V152A16,16,0,0,0,208,136Zm0,64H48V152H208v48Zm0-160H48A16,16,0,0,0,32,56v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V56A16,16,0,0,0,208,40Zm0,64H48V56H208v48ZM192,80a12,12,0,1,1-12-12A12,12,0,0,1,192,80Zm0,96a12,12,0,1,1-12-12A12,12,0,0,1,192,176Z"/>',
  sliders: '<path d="M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z"/>',
  check: '<path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"/>',
  command: '<path d="M180,144H160V112h20a36,36,0,1,0-36-36V96H112V76a36,36,0,1,0-36,36H96v32H76a36,36,0,1,0,36,36V160h32v20a36,36,0,1,0,36-36ZM160,76a20,20,0,1,1,20,20H160ZM56,76a20,20,0,0,1,40,0V96H76A20,20,0,0,1,56,76ZM96,180a20,20,0,1,1-20-20H96Zm16-68h32v32H112Zm68,88a20,20,0,0,1-20-20V160h20a20,20,0,0,1,0,40Z"/>',
  close: '<path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"/>',
  minus: '<path d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128Z"/>',
  think: '<path d="M176,232a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h80A8,8,0,0,1,176,232Zm40-128a87.55,87.55,0,0,1-33.64,69.21A16.24,16.24,0,0,0,176,186v6a16,16,0,0,1-16,16H96a16,16,0,0,1-16-16v-6a16,16,0,0,0-6.23-12.66A87.59,87.59,0,0,1,40,104.49C39.74,56.83,78.26,17.14,125.88,16A88,88,0,0,1,216,104Zm-16,0a72,72,0,0,0-73.74-72c-39,.92-70.47,33.39-70.26,72.39a71.65,71.65,0,0,0,27.64,56.3A32,32,0,0,1,96,186v6h64v-6a32.15,32.15,0,0,1,12.47-25.35A71.65,71.65,0,0,0,200,104Zm-16.11-9.34a57.6,57.6,0,0,0-46.56-46.55,8,8,0,0,0-2.66,15.78c16.57,2.79,30.63,16.85,33.44,33.45A8,8,0,0,0,176,104a9,9,0,0,0,1.35-.11A8,8,0,0,0,183.89,94.66Z"/>',
  clock: '<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm64-88a8,8,0,0,1-8,8H128a8,8,0,0,1-8-8V72a8,8,0,0,1,16,0v48h48A8,8,0,0,1,192,128Z"/>',
  server: '<path d="M128,24C74.17,24,32,48.6,32,80v96c0,31.4,42.17,56,96,56s96-24.6,96-56V80C224,48.6,181.83,24,128,24Zm80,104c0,9.62-7.88,19.43-21.61,26.92C170.93,163.35,150.19,168,128,168s-42.93-4.65-58.39-13.08C55.88,147.43,48,137.62,48,128V111.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64ZM69.61,53.08C85.07,44.65,105.81,40,128,40s42.93,4.65,58.39,13.08C200.12,60.57,208,70.38,208,80s-7.88,19.43-21.61,26.92C170.93,115.35,150.19,120,128,120s-42.93-4.65-58.39-13.08C55.88,99.43,48,89.62,48,80S55.88,60.57,69.61,53.08ZM186.39,202.92C170.93,211.35,150.19,216,128,216s-42.93-4.65-58.39-13.08C55.88,195.43,48,185.62,48,176V159.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64V176C208,185.62,200.12,195.43,186.39,202.92Z"/>',
  book: '<path d="M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z"/>',
  pin: '<path d="M235.32,81.37,174.63,20.69a16,16,0,0,0-22.63,0L98.37,74.49c-10.66-3.34-35-7.37-60.4,13.14a16,16,0,0,0-1.29,23.78L85,159.71,42.34,202.34a8,8,0,0,0,11.32,11.32L96.29,171l48.29,48.29A16,16,0,0,0,155.9,224c.38,0,.75,0,1.13,0a15.93,15.93,0,0,0,11.64-6.33c19.64-26.1,17.75-47.32,13.19-60L235.33,104A16,16,0,0,0,235.32,81.37ZM224,92.69h0l-57.27,57.46a8,8,0,0,0-1.49,9.22c9.46,18.93-1.8,38.59-9.34,48.62L48,100.08c12.08-9.74,23.64-12.31,32.48-12.31A40.13,40.13,0,0,1,96.81,91a8,8,0,0,0,9.25-1.51L163.32,32,224,92.68Z"/>',
  checkCircle: '<path d="M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM232,128A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z"/>',
  info: '<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm16-40a8,8,0,0,1-8,8,16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40A8,8,0,0,1,144,176ZM112,84a12,12,0,1,1,12,12A12,12,0,0,1,112,84Z"/>',
  play: '<path d="M232.4,114.49,88.32,26.35a16,16,0,0,0-16.2-.3A15.86,15.86,0,0,0,64,39.87V216.13A15.94,15.94,0,0,0,80,232a16.07,16.07,0,0,0,8.36-2.35L232.4,141.51a15.81,15.81,0,0,0,0-27ZM80,215.94V40l143.83,88Z"/>',
  arrowUpRight: '<path d="M200,64V168a8,8,0,0,1-16,0V83.31L69.66,197.66a8,8,0,0,1-11.32-11.32L172.69,72H88a8,8,0,0,1,0-16H192A8,8,0,0,1,200,64Z"/>',
  eye: '<path d="M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.47,133.47,0,0,1,25,128,133.33,133.33,0,0,1,48.07,97.25C70.33,75.19,97.22,64,128,64s57.67,11.19,79.93,33.25A133.46,133.46,0,0,1,231.05,128C223.84,141.46,192.43,192,128,192Zm0-112a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Z"/>',
  square: '<path d="M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32Zm0,176H48V48H208V208Z"/>',
}

const IF = {
  bubble: '<path d="M232,128A104,104,0,0,1,79.12,219.82L45.07,231.17a16,16,0,0,1-20.24-20.24l11.35-34.05A104,104,0,1,1,232,128Z"/>',
  folder: '<path d="M232,88V200.89A15.13,15.13,0,0,1,216.89,216H40a16,16,0,0,1-16-16V64A16,16,0,0,1,40,48H93.33a16.12,16.12,0,0,1,9.6,3.2L130.67,72H216A16,16,0,0,1,232,88Z"/>',
  gear: '<path d="M237.94,107.21a8,8,0,0,0-3.89-5.4l-29.83-17-.12-33.62a8,8,0,0,0-2.83-6.08,111.91,111.91,0,0,0-36.72-20.67,8,8,0,0,0-6.46.59L128,41.85,97.88,25a8,8,0,0,0-6.47-.6A111.92,111.92,0,0,0,54.73,45.15a8,8,0,0,0-2.83,6.07l-.15,33.65-29.83,17a8,8,0,0,0-3.89,5.4,106.47,106.47,0,0,0,0,41.56,8,8,0,0,0,3.89,5.4l29.83,17,.12,33.63a8,8,0,0,0,2.83,6.08,111.91,111.91,0,0,0,36.72,20.67,8,8,0,0,0,6.46-.59L128,214.15,158.12,231a7.91,7.91,0,0,0,3.9,1,8.09,8.09,0,0,0,2.57-.42,112.1,112.1,0,0,0,36.68-20.73,8,8,0,0,0,2.83-6.07l.15-33.65,29.83-17a8,8,0,0,0,3.89-5.4A106.47,106.47,0,0,0,237.94,107.21ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z"/>',
  sliders: '<path d="M32,80a8,8,0,0,1,8-8H77.17a28,28,0,0,1,53.66,0H216a8,8,0,0,1,0,16H130.83a28,28,0,0,1-53.66,0H40A8,8,0,0,1,32,80Zm184,88H194.83a28,28,0,0,0-53.66,0H40a8,8,0,0,0,0,16H141.17a28,28,0,0,0,53.66,0H216a8,8,0,0,0,0-16Z"/>',
  server: '<path d="M128,24C74.17,24,32,48.6,32,80v96c0,31.4,42.17,56,96,56s96-24.6,96-56V80C224,48.6,181.83,24,128,24Zm80,104c0,9.62-7.88,19.43-21.61,26.92C170.93,163.35,150.19,168,128,168s-42.93-4.65-58.39-13.08C55.88,147.43,48,137.62,48,128V111.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64Zm-21.61,74.92C170.93,211.35,150.19,216,128,216s-42.93-4.65-58.39-13.08C55.88,195.43,48,185.62,48,176V159.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64V176C208,185.62,200.12,195.43,186.39,202.92Z"/>',
  type: '<path d="M200,156c0,6.5-7.33,12-16,12s-16-5.5-16-12,7.33-12,16-12S200,149.5,200,156ZM232,56V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM143.37,172.88l-44-104a8,8,0,0,0-14.74,0l-44,104a8,8,0,0,0,14.74,6.24L66.84,152h50.32l11.47,27.12a8,8,0,0,0,14.74-6.24ZM216,124c0-15.44-14.36-28-32-28a34.86,34.86,0,0,0-20.78,6.68,8,8,0,0,0,9.56,12.83A18.84,18.84,0,0,1,184,112c8.56,0,15.8,5.36,16,11.76v8A35.24,35.24,0,0,0,184,128c-17.64,0-32,12.56-32,28s14.36,28,32,28a35.13,35.13,0,0,0,16.93-4.26A8,8,0,0,0,216,176ZM73.61,136h36.78L92,92.53Z"/>',
  book: '<path d="M240,56V200a8,8,0,0,1-8,8H160a24,24,0,0,0-24,23.94,7.9,7.9,0,0,1-5.12,7.55A8,8,0,0,1,120,232a24,24,0,0,0-24-24H24a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H88a32,32,0,0,1,32,32v87.73a8.17,8.17,0,0,0,7.47,8.25,8,8,0,0,0,8.53-8V80a32,32,0,0,1,32-32h64A8,8,0,0,1,240,56Z"/>',
  chart: '<path d="M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1,0-16h8V136a8,8,0,0,1,8-8H72a8,8,0,0,1,8,8v64H96V88a8,8,0,0,1,8-8h32a8,8,0,0,1,8,8V200h16V40a8,8,0,0,1,8-8h40a8,8,0,0,1,8,8V200h8A8,8,0,0,1,232,208Z"/>',
  drive: '<path d="M208,40H48A16,16,0,0,0,32,56v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V56A16,16,0,0,0,208,40ZM180,92a12,12,0,1,1,12-12A12,12,0,0,1,180,92Z"/><path d="M208,136H48a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V152A16,16,0,0,0,208,136Zm-28,52a12,12,0,1,1,12-12A12,12,0,0,1,180,188Z"/>',
}


const icon = (name, size = 16, cls = '') => {
  const flip = name === 'sidebarRight' ? ' style="transform:scaleX(-1)"' : ''
  return `<svg class="i ${cls}" width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor"${flip} aria-hidden="true">${I[name] || ''}</svg>`
}

const tile = (color, name) =>
  `<span class="tile" style="--tile:${color}"><svg class="i" width="12" height="12" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${IF[name] || I[name] || ''}</svg></span>`

const chev = (cls = '') => `<span class="chev ${cls}">${icon('chevronRight', 11)}</span>`

/* ── shared content ─────────────────────────────────────────────────── */

const CONVS = ['温度与缩放', '为什么除以 √d_k', '长上下文的代价', '位置编码的两种写法', '稀疏注意力笔记', '重参数化与秩']

const PROJECTS = [
  {
    name: 'Transformer 精读',
    open: true,
    chats: ['多头到底在学什么', '残差流的加法', 'LayerNorm 的位置'],
    files: ['notes.md', 'attention.pdf']
  },
  { name: '推理优化', open: false, chats: [], files: [] }
]

function triLights() {
  return `<div class="traffic" aria-hidden="true"><span class="tl red"></span><span class="tl yellow"></span><span class="tl green"></span></div>`
}

function sidebar(active = '温度与缩放', opts = {}) {
  const { compactSettings = false, target = '', currentFile = '' } = opts
  const row = (name, extra = '') =>
    `<button class="side-row${name === active ? ' is-active' : ''}${name === target ? ' is-target' : ''}" data-row="${name}">
       <span class="side-title" data-ellipsis>${name}</span>${extra}
     </button>`
  return `<aside class="sidebar">
    ${triLights()}
    <div class="side-scroll">
      <div class="side-section">
        <div class="side-head">
          <span class="side-head-label">${tile('var(--sys-blue)', 'bubble')}对话</span>
          <button class="side-plus" aria-label="新建对话">${icon('plus', 13)}</button>
        </div>
        <div class="side-rows">${CONVS.map((name) => row(name, name === '温度与缩放' ? '<span class="side-count">5 轮</span>' : '')).join('')}</div>
      </div>
      <div class="side-section">
        <div class="side-head">
          <span class="side-head-label">${tile('var(--sys-orange)', 'folder')}项目</span>
          <button class="side-plus" aria-label="新建项目">${icon('plus', 13)}</button>
        </div>
        <div class="side-rows">
          ${PROJECTS.map((p) => {
            if (!p.open)
              return `<button class="side-row side-project"><span class="side-disclosure">${icon('chevronRight', 10)}</span><span class="side-title" data-ellipsis>${p.name}</span></button>`
            return `<button class="side-row side-project is-open"><span class="side-disclosure">${icon('chevronDown', 10)}</span><span class="side-title" data-ellipsis>${p.name}</span></button>
              ${p.chats.map((name) => `<button class="side-row side-nested"><span class="side-branch-line"></span><span class="side-title" data-ellipsis>${name}</span></button>`).join('')}
              ${p.files
                .map(
                  (file) => `<button class="side-row side-nested side-file${file === currentFile ? ' is-current' : ''}">
                    <span class="side-file-icon">${icon(file.endsWith('.pdf') ? 'doc' : 'doc', 13)}</span>
                    <span class="side-title" data-ellipsis>${file}</span></button>`
                )
                .join('')}`
          }).join('')}
        </div>
      </div>
    </div>
    <div class="side-foot">
      <button class="side-row side-settings">${tile('var(--sys-gray)', 'gear')}<span class="side-title">设置</span><span class="side-kbd">⌘,</span></button>
    </div>
  </aside>`
}

function toolbar(opts) {
  const { title = '', meta = '', left = '', actions = '', active = {} } = opts
  return `<header class="toolbar">
    <div class="toolbar-left">${left}${title ? `<h1 class="toolbar-title" data-ellipsis>${title}</h1>` : ''}${meta ? `<span class="toolbar-meta">${meta}</span>` : ''}</div>
    <div class="toolbar-right">
      ${actions}
      <div class="capsule-group">
        ${active.branch ? `<button class="cap-btn is-on" aria-label="检查器">${icon('sidebarRight', 16)}</button>` : ''}
        <button class="cap-btn" aria-label="新建对话">${icon('plus', 16)}</button>
        <button class="cap-btn${active.inspector ? ' is-on' : ''}" aria-label="显示检查器">${icon('sidebarRight', 16)}</button>
        <span class="cap-sep"></span>
        <button class="cap-btn" aria-label="更多">${icon('ellipsis', 16)}</button>
      </div>
    </div>
  </header>`
}

const presetChip = (label = '主思考', open = false) =>
  `<button class="chip${open ? ' is-open' : ''}" id="preset-btn">${label}${icon('updown', 10)}</button>`

const thinkChip = '<button class="chip chip-quiet">' + icon('think', 13) + '默认</button>'

function composer(opts = {}) {
  const { value = '', streaming = false, focus = false, presetOpen = false, placeholder = '问点什么…', ctx = '' } = opts
  return `<div class="composer${focus ? ' is-focus' : ''}" id="composer">
    <div class="composer-input">${
      value
        ? `<span class="composer-text">${value}</span><span class="caret"></span>`
        : `<span class="composer-placeholder">${placeholder}</span><span class="caret"></span>`
    }</div>
    <div class="composer-foot">
      <div class="foot-left">
        ${presetChip('主思考', presetOpen)}
        ${thinkChip}
        <button class="icon-btn icon-btn-sm" aria-label="添加附件">${icon('paperclip', 15)}</button>
      </div>
      <div class="foot-right">
        ${ctx ? `<span class="ctx-use"><span class="ring-mini" aria-hidden="true"><i style="--p:${ctx}"></i></span>${ctx}</span>` : ''}
        <span class="model-note">⌘↩</span>
        ${streaming ? `<button class="send-btn is-stop" aria-label="停止">${icon('stop', 15)}</button>` : `<button class="send-btn" aria-label="发送">${icon('send', 15)}</button>`}
      </div>
    </div>
  </div>`
}

function statsRow(left = '5 轮 · 28 tok/s', mid = '1,284 token · 缓存 81%', ring = '18%') {
  return `<div class="stats-row"><span>${left}</span><span class="stats-dot"></span><span>${mid}</span><span class="stats-dot"></span><span class="ring-mini" aria-hidden="true"><i style="--p:${ring}"></i></span><span>${ring}</span></div>`
}

function processRow(opts = {}) {
  const { title = '思考中', meta = '', time = '4.7s', running = true } = opts
  return `<div class="process${running ? ' is-running' : ''}">
    ${running ? '<span class="spinner"></span>' : `<span class="process-done">${icon('checkCircle', 14)}</span>`}
    <span class="process-title">${title}</span>
    ${meta ? `<span class="process-meta">${meta}</span>` : ''}
    <span class="process-time">${time}</span>
    ${chev()}
  </div>`
}

function userBubble(text, cls = '') {
  return `<div class="user-line ${cls}"><div class="user-bubble">${text}</div></div>`
}

function answerChrome(meta, actions = true, branches = true) {
  return `<div class="answer-meta">
      <span class="meta-model">${meta}</span>
      ${
        actions
          ? `<span class="answer-actions">
              <button class="icon-btn icon-btn-xs" aria-label="复制">${icon('copy', 14)}</button>
              <button class="icon-btn icon-btn-xs" aria-label="开分支">${icon('branch', 14)}</button>
              <button class="icon-btn icon-btn-xs" aria-label="存入笔记">${icon('note', 14)}</button>
              <button class="icon-btn icon-btn-xs" aria-label="更多">${icon('ellipsis', 14)}</button>
            </span>`
          : ''
      }
    </div>
    ${
      branches
        ? `<div class="branch-tail">
            <span class="branch-tail-label">${icon('branch', 13)} 2 分支</span>
            <button class="branch-chip"><span class="branch-chip-dot"></span><span data-ellipsis>温度改的是分布的陡峭程度</span><span class="branch-chip-count">3 轮</span></button>
            <button class="branch-chip is-empty"><span class="branch-chip-dot"></span><span data-ellipsis>不改变注意力的排序</span></button>
            <button class="branch-new">${icon('plus', 12)} 新分支</button>
          </div>`
        : ''
    }`
}

/* The long answer. `%SEL%` is swapped for either a highlighted selection
   (screen 2) or an accent wash marking the source of a branch (screen 3). */
function answerBody(selected) {
  const tail =
    selected === 'selection'
      ? '<span class="is-selected" id="selection-target">不改变注意力的排序</span>'
      : selected === 'source'
        ? '<span class="is-source">不改变注意力的排序</span>'
        : '不改变注意力的排序'
  return `<div class="answer">
    <p>缩放和温度作用的位置不同。温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差：如果不修，softmax 会在高维下饱和，梯度几乎消失。原论文在<a class="text-link" href="#">第 3.2.1 节</a>给了这个解释。</p>
    <p>设 q、k 的每一维独立、均值 0、方差 1，则点积 <span class="tex" data-tex="q\\cdot k=\\sum_{i=1}^{d_k} q_i k_i"></span> 的方差是 <span class="tex" data-tex="d_k"></span>。除以 <span class="tex" data-tex="\\sqrt{d_k}"></span> 后方差回到 1。</p>
    <h3 class="answer-h3">两件事的区别</h3>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>手段</th><th>改动</th><th>结果</th></tr></thead>
        <tbody>
          <tr><td>除以 √d_k</td><td>logits 的方差</td><td>softmax 不饱和</td></tr>
          <tr><td>温度 T</td><td>分布的陡峭度</td><td>采样更集中</td></tr>
          <tr><td>长度惩罚</td><td>重复的概率</td><td>减少复读</td></tr>
        </tbody>
      </table>
    </div>
    <div class="code-block${selected === 'selection' ? ' is-sel-host' : ''}">
      <div class="code-head"><span>python</span><button class="code-copy">${icon('copy', 12)} 复制</button></div>
      <pre><code><span class="tok-name">scores</span> = <span class="tok-name">q</span> @ <span class="tok-name">k</span>.<span class="tok-fn">transpose</span>(-<span class="tok-num">2</span>, -<span class="tok-num">1</span>) / math.<span class="tok-fn">sqrt</span>(d_k)
<span class="tok-name">weights</span> = scores.<span class="tok-fn">softmax</span>(dim=-<span class="tok-num">1</span>)
<span class="tok-name">out</span> = weights @ <span class="tok-name">v</span></code></pre>
    </div>
    <p>除以 √d_k 只改 logits 的尺度，<strong>${tail}</strong>。</p>
    ${answerChrome('主思考 · e2e-model · 用时 6.2s · 1,284 token · 28 tok/s · 缓存 81%')}
  </div>`
}

function selectionPopover() {
  return `<div class="popover selection-pop" id="selection-pop">
    <div class="sel-actions">
      <button class="sel-btn is-primary">${icon('branch', 14)}开分支</button>
      <span class="sel-sep"></span>
      <button class="sel-btn">${icon('note', 14)}存入笔记</button>
    </div>
    <button class="sel-more" aria-label="更多">${icon('ellipsis', 14)}</button>
    <span class="arrow arrow-down"></span>
  </div>`
}

function inspectorScreen() {
  return `<aside class="inspector">
    <div class="insp-head">
      <div class="segmented">
        <button class="seg is-on">分支</button>
        <button class="seg">笔记</button>
      </div>
      <button class="icon-btn icon-btn-sm" aria-label="新建分支">${icon('plus', 15)}</button>
    </div>
    <div class="insp-scroll">
      <div class="insp-section-title">分支 <span class="count">2</span></div>
      <button class="branch-card is-selected">
        <span class="branch-card-title" data-ellipsis>温度改的是分布的陡峭程度</span>
        <span class="branch-card-meta">3 轮 · 1,024 token</span>
        ${chev()}
      </button>
      <button class="branch-card">
        <span class="branch-card-title" data-ellipsis>不改变注意力的排序</span>
        <span class="branch-card-meta">空分支</span>
        ${chev()}
      </button>
      <div class="insp-divider"></div>
      <blockquote class="branch-quote">温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。</blockquote>
      <div class="inherited-row"><span>继承 10 条消息</span><button class="text-btn">查看</button></div>
      <div class="branch-thread">
        ${userBubble('那温度调到 0 是不是等价于取 argmax？', 'is-small')}
        <div class="branch-answer">采样时近似是；但实现里通常把 0 换成极小值，避免除以零。训练里的 softmax 不受这个参数影响。</div>
        ${userBubble('top-p 和温度一起用时，先后顺序有影响吗？', 'is-small')}
        ${processRow({ title: '思考中', time: '3.1s' })}
        <div class="branch-answer is-streaming">有。多数实现先除以温度，再按 top-p 截断，所以温度会改变落进<span class="caret"></span></div>
      </div>
    </div>
    <div class="insp-foot">
      <div class="mini-composer"><span>追问…</span><button class="send-btn is-stop" aria-label="停止">${icon('stop', 13)}</button></div>
      <div class="insp-stats">继承 10 条 · 缓存 81%</div>
    </div>
  </aside>`
}

/* ── screens ─────────────────────────────────────────────────────────── */

function screenEmpty() {
  return `<div class="app">
    ${sidebar('')}
    <main class="content content-empty">
      ${toolbar({})}
      <div class="content-body">
        <div class="empty-slot">
          ${composer({ placeholder: '问点什么…' })}
          <div class="recent-row">
            <button class="recent-pill">${icon('bubble', 12)}温度与缩放</button>
            <button class="recent-pill">${icon('bubble', 12)}为什么除以 √d_k</button>
            <button class="recent-pill">${icon('bubble', 12)}长上下文的代价</button>
          </div>
        </div>
      </div>
    </main>
  </div>`
}

function screenConversation(opts = {}) {
  const { motion = null } = opts
  return `<div class="app">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button>`,
        active: { inspector: false }
      })}
      <div class="content-scroll" id="conv-scroll">
        <div class="reading-col">
          <div class="round">
            ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。')}
            <div class="answer-wrap">
              ${processRow({ title: '过程', meta: '思考 2 次 · 调用 1 次', time: '6.2s', running: false })}
              ${answerBody('selection')}
            </div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ focus: false , ctx: '18%' })}
      </div>
      ${selectionPopover()}
      ${motion === 'selection' ? '<span class="motion-tag" aria-hidden="true"></span>' : ''}
    </main>
  </div>`
}

function screenBranch() {
  return `<div class="app is-inspected">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button>`,
        active: { inspector: true }
      })}
      <div class="content-scroll is-pushed">
        <div class="reading-col">
          <div class="round">
            ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。')}
            <div class="answer-wrap">
              ${processRow({ title: '过程', meta: '思考 2 次 · 调用 1 次', time: '6.2s', running: false })}
              ${answerBody('source')}
            </div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ ctx: '18%' })}
      </div>
    </main>
    ${inspectorScreen()}
  </div>`
}

function screenStreaming() {
  return `<div class="app">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button>`
      })}
      <div class="content-scroll">
        <div class="reading-col">
          <div class="round round-earlier">
            ${userBubble('温度调低时，为什么输出反而更呆？')}
            <div class="answer answer-short"><p>低温度把分布压尖，采样几乎总落在概率最高的一小撮 token 上。重复和套路化不是模型变笨，而是随机性被拿走了。</p></div>
          </div>
          <div class="round">
            ${userBubble('如果 d_k 很小，比如 8，还需要缩放吗？')}
            <div class="answer-wrap">
              ${processRow({ title: '思考中', meta: '读取 1 个文件', time: '4.7s' })}
              <div class="answer is-streaming">
                <p>影响会小很多。d_k = 8 时点积的标准差约为 2.8，softmax 还不至于<span class="caret"></span></p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ streaming: true, ctx: '21%' })}
      </div>
    </main>
  </div>`
}

function presetMenu() {
  return `<div class="popover preset-menu" id="preset-menu">
    <div class="menu-label">预设</div>
    <button class="menu-item is-selected"><span class="menu-check">${icon('check', 13)}</span><span class="menu-text"><span class="menu-name">主思考</span><span class="menu-sub">claude-opus</span></span><span class="menu-kbd">⌘1</span></button>
    <button class="menu-item"><span class="menu-check"></span><span class="menu-text"><span class="menu-name">快速回答</span><span class="menu-sub">deepseek-chat</span></span><span class="menu-kbd">⌘2</span></button>
    <button class="menu-item is-hover"><span class="menu-check"></span><span class="menu-text"><span class="menu-name">精读</span><span class="menu-sub">claude-sonnet</span></span><span class="menu-kbd">⌘3</span></button>
    <button class="menu-item"><span class="menu-check"></span><span class="menu-text"><span class="menu-name">数学</span><span class="menu-sub">qwen-max</span></span><span class="menu-kbd">⌘4</span></button>
    <div class="menu-sep"></div>
    <button class="menu-item"><span class="menu-check"></span><span class="menu-text"><span class="menu-name">自定义…</span></span><span class="menu-kbd">⌘5</span></button>
    <span class="arrow arrow-down"></span>
  </div>`
}

function screenMenuPreset() {
  return `<div class="app">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button>`
      })}
      <div class="content-scroll">
        <div class="reading-col">
          <div class="round">
            ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。')}
            <div class="answer-wrap">
              ${processRow({ title: '过程', meta: '思考 2 次 · 调用 1 次', time: '6.2s', running: false })}
              ${answerBody('none')}
            </div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ presetOpen: true , ctx: '18%' })}
      </div>
      ${presetMenu()}
    </main>
  </div>`
}

function contextMenu() {
  return `<div class="popover ctx-menu" id="ctx-menu">
    <button class="menu-item"><span class="menu-text"><span class="menu-name">重命名</span></span><span class="menu-kbd">↩</span></button>
    <button class="menu-item is-hover" id="move-item"><span class="menu-text"><span class="menu-name">移到项目</span></span><span class="menu-kbd">${icon('chevronRight', 11)}</span></button>
    <button class="menu-item"><span class="menu-text"><span class="menu-name">导出为 Markdown</span></span><span class="menu-kbd">⌘⇧E</span></button>
    <div class="menu-sep"></div>
    <button class="menu-item is-danger"><span class="menu-text"><span class="menu-name">删除</span></span><span class="menu-kbd">⌫</span></button>
    <span class="arrow arrow-left"></span>
  </div>
  <div class="popover submenu" id="submenu">
    <button class="menu-item"><span class="menu-text"><span class="menu-name">Transformer 精读</span></span></button>
    <button class="menu-item"><span class="menu-text"><span class="menu-name">推理优化</span></span></button>
    <span class="arrow arrow-left"></span>
  </div>`
}

function screenMenuContext() {
  return `<div class="app">
    ${sidebar('温度与缩放', { target: '为什么除以 √d_k' })}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button>`
      })}
      <div class="content-scroll">
        <div class="reading-col">
          <div class="round">
            ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。')}
            <div class="answer-wrap">
              ${processRow({ title: '过程', meta: '思考 2 次 · 调用 1 次', time: '6.2s', running: false })}
              ${answerBody('none')}
            </div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ ctx: '14%' })}
      </div>
      ${contextMenu()}
    </main>
  </div>`
}

const NOTES_MD = `<h1>Transformer 精读笔记</h1>
<h2>注意力</h2>
<ul>
  <li>缩放点积：<code>scores / √d_k</code>，防止 softmax 饱和</li>
  <li>多头 = 多组投影并行，再拼接</li>
  <li>因果掩码：上三角置 −∞</li>
</ul>
<h2>待查</h2>
<ul class="task-list">
  <li><span class="task-box"></span>ALiBi 与 RoPE 的外推对比</li>
  <li><span class="task-box is-done">${icon('check', 10)}</span><span class="task-done">Pre-LN 为什么更稳</span></li>
  <li><span class="task-box"></span>FlashAttention 的分块方式</li>
</ul>
<blockquote>读第 3.2 节时的疑问：缩放因子能不能学出来？</blockquote>`

function convoPanel(kind = 'paper') {
  const notes = kind === 'notes'
  const source = notes ? 'notes.md · 待查' : 'attention.pdf · 第 4 页'
  const question = notes
    ? '缩放因子能不能学出来？'
    : '这句话里的 "extremely small gradients" 是怎么来的？'
  const body = notes
    ? `<p>可以。把固定的 <span class="tex" data-tex="1/\\sqrt{d_k}"></span> 换成一个可学习的标量 α，和 q、k 的投影一起训练；α 只改软硬的尺度，排序仍由 q·k 决定。</p>
       <p>初始化还是 <span class="tex" data-tex="1/\\sqrt{d_k}"></span>。这样一开始就复现原来的缩放，训练只在这个点附近挪。</p>
       <p>代价是 α 可能变大到让 softmax 重新饱和；常见做法是给 α 加约束，或按头单独初始化。</p>`
    : `<p>点积的方差随 d_k 线性增长，logits 的幅度也跟着变大。softmax 的输入一大，指数项就把其他位置压到接近 0，输出接近 one-hot。</p>
       <p>这时梯度里会出现 <span class="tex" data-tex="p_i(1-p_i)"></span> 这样的因子；p 接近 0 或 1 时它都趋于 0，所以梯度极小。</p>
       <div class="panel-chart">
         <svg viewBox="0 0 300 92" aria-label="softmax 饱和曲线">
           <path d="M8 84H292M8 84V8" class="axis"/>
           <path d="M8 82C70 82 118 74 160 52S240 14 292 12" class="curve"/>
           <circle cx="252" cy="17" r="3.5" class="dot"/>
           <text x="200" y="88" class="chart-label">d_k</text>
           <text x="14" y="18" class="chart-label">p</text>
         </svg>
       </div>
       <p>d_k = 8 时这个效应还看不见；d_k 上到 64、512，只差没缩放的那一版就会开始饱和。</p>`
  const branch = notes ? '缩放因子能不能学出来？' : '不改变注意力的排序'
  const meta = notes
    ? '主思考 · e2e-model · 用时 3.8s · 742 token · 26 tok/s · 缓存 79%'
    : '主思考 · e2e-model · 用时 5.0s · 1,102 token · 27 tok/s · 缓存 81%'
  const fold = notes ? '来源 · notes.md 待查' : '更早 · 第 3 轮'
  return `<aside class="convo-panel">
    <div class="panel-head"><span class="panel-title">主对话</span><div class="panel-head-actions"><span class="panel-meta">${notes ? '1 轮' : '5 轮'}</span><button class="icon-btn icon-btn-xs" aria-label="更多">${icon('ellipsis', 14)}</button></div></div>
    <div class="panel-scroll">
      <div class="source-chip">${icon('doc', 12)}<span data-ellipsis>${source}</span></div>
      ${userBubble(question, 'is-small')}
      <div class="panel-answer">
        ${body}
        <div class="panel-branch">
          <span class="panel-branch-label">${icon('branch', 12)} ${notes ? '1 分支' : '2 分支'}</span>
          <span class="panel-branch-src" data-ellipsis>${branch}</span>
        </div>
        ${answerChrome(meta, false, false)}
      </div>
      <div class="panel-folded">
        <span class="srow-note">${fold}</span>
        <span class="panel-folded-q" data-ellipsis>${notes ? '读第 3.2 节时的疑问' : '方差为什么和 d_k 成正比？'}</span>
      </div>
    </div>
    <div class="panel-composer">${composer({})}</div>
  </aside>`
}

function screenFile() {
  return `<div class="app has-panel">
    ${sidebar('', { currentFile: 'notes.md' })}
    <main class="content">
      ${toolbar({
        left: `<div class="file-nav"><button class="icon-btn icon-btn-sm" aria-label="后退">${icon('chevronLeft', 15)}</button><button class="icon-btn icon-btn-sm is-disabled" aria-label="前进">${icon('chevronRight', 15)}</button></div>
          <span class="crumb">Transformer 精读</span><span class="crumb-sep">/</span><h1 class="toolbar-title">notes.md</h1><span class="file-state">已保存</span>`,
        actions: `<button class="text-capsule">${icon('export', 14)}<span>导出</span></button>`
      })}
      <div class="file-stage">
        <article class="paper file-paper">
          <div class="markdown">${NOTES_MD}</div>
        </article>
      </div>
    </main>
    ${convoPanel('notes')}
  </div>`
}

const PDF_COLS = [
  'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism.',
  'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely. Experiments on two machine translation tasks show these models to be superior in quality.',
  'Recurrent models typically factor computation along the symbol positions of the input and output sequences. Aligning the positions to steps in computation time, they generate a sequence of hidden states as a function of the previous hidden state.',
  'Attention mechanisms have become an integral part of compelling sequence modeling and transduction models in various tasks, allowing modeling of dependencies without regard to their distance in the input or output sequences.'
]

function screenPdf() {
  return `<div class="app has-panel">
    ${sidebar('', { currentFile: 'attention.pdf' })}
    <main class="content">
      ${toolbar({
        left: `<div class="file-nav"><button class="icon-btn icon-btn-sm" aria-label="后退">${icon('chevronLeft', 15)}</button><button class="icon-btn icon-btn-sm" aria-label="前进">${icon('chevronRight', 15)}</button></div>
          <span class="crumb">Transformer 精读</span><span class="crumb-sep">/</span><h1 class="toolbar-title">attention.pdf</h1><span class="toolbar-meta">9 页</span>`,
        actions: `<button class="text-capsule">${icon('export', 14)}<span>引用</span></button>`
      })}
      <div class="file-stage">
        <article class="paper pdf-paper" id="pdf-paper">
          <div class="pdf-page">1</div>
          <h1 class="pdf-title">Attention Is All You Need</h1>
          <div class="pdf-authors">Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin</div>
          <div class="pdf-abs"><b>Abstract</b> ${PDF_COLS[0]}</div>
          <div class="pdf-cols">
            <div>
              <h2 class="pdf-h2">3.2.1 Scaled Dot-Product Attention</h2>
              <p>${PDF_COLS[1]}</p>
              <p>We call our particular attention "Scaled Dot-Product Attention". The input consists of queries and keys of dimension <i>d<sub>k</sub></i>, and values of dimension <i>d<sub>v</sub></i>. We compute the dot products of the query with all keys, divide each by <span class="tex" data-tex="\\sqrt{d_k}"></span>, and apply a softmax function to obtain the weights on the values.</p>
              <p>In practice, we compute the attention function on a set of queries simultaneously, packed together into a matrix <i>Q</i>.</p>
            </div>
            <div>
              <p class="pdf-sel-p"><span class="pdf-selected" id="pdf-selected">We suspect that for large values of <i>d<sub>k</sub></i>, the dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.</span></p>
              <p>The two most commonly used attention functions are additive attention, and dot-product attention. Dot-product attention is identical to our algorithm, except for the scaling factor.</p>
              <p>While for small values of <i>d<sub>k</sub></i> the two mechanisms perform similarly, additive attention outperforms dot product attention without scaling for larger values of <i>d<sub>k</sub></i>.</p>
            </div>
          </div>
          <div class="pdf-figure">
            <svg viewBox="0 0 320 250" aria-label="Scaled Dot-Product Attention">
              <defs>
                <marker id="pdf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
                  <path d="M0 0 10 5 0 10z" fill="#8e8e93"/>
                </marker>
              </defs>
              <rect x="8" y="6" width="64" height="24" rx="3" class="fig-box"/><text x="40" y="21" class="fig-label">K</text>
              <rect x="8" y="40" width="64" height="24" rx="3" class="fig-box"/><text x="40" y="55" class="fig-label">Q</text>
              <rect x="120" y="20" width="80" height="30" rx="3" class="fig-box"/><text x="160" y="38" class="fig-label">MatMul</text>
              <rect x="120" y="64" width="80" height="26" rx="3" class="fig-box"/><text x="160" y="80" class="fig-label">Scale</text>
              <rect x="120" y="104" width="80" height="26" rx="3" class="fig-box"/><text x="160" y="120" class="fig-label">Mask (opt.)</text>
              <rect x="120" y="144" width="80" height="26" rx="3" class="fig-box"/><text x="160" y="160" class="fig-label">SoftMax</text>
              <rect x="120" y="184" width="80" height="26" rx="3" class="fig-box"/><text x="160" y="200" class="fig-label">MatMul</text>
              <rect x="248" y="184" width="56" height="26" rx="3" class="fig-box"/><text x="276" y="200" class="fig-label">V</text>
              <path d="M72 18h20a28 28 0 0 1 28 17" class="fig-line" marker-end="url(#pdf-arrow)"/>
              <path d="M72 52h20a28 28 0 0 0 28-17" class="fig-line" marker-end="url(#pdf-arrow)"/>
              <path d="M160 50v14M160 90v14M160 130v14M160 170v14" class="fig-line" marker-end="url(#pdf-arrow)"/>
              <path d="M248 197h-48" class="fig-line" marker-end="url(#pdf-arrow)"/>
              <path d="M160 210v18" class="fig-line" marker-end="url(#pdf-arrow)"/>
              <text x="160" y="242" class="fig-label">输出</text>
            </svg>
            <div class="fig-cap">Scaled Dot-Product Attention</div>
          </div>
          <h2 class="pdf-h2 pdf-h2-sub">3.2.2 Multi-Head Attention</h2>
          <div class="pdf-cols pdf-cols-multi">
            <div>
              <p>Instead of performing a single attention function with <i>d<sub>model</sub></i>-dimensional keys, values and queries, it is beneficial to linearly project the queries, keys and values <i>h</i> times with different, learned linear projections.</p>
            </div>
            <div>
              <p>On each of these projected versions of queries, keys and values we then perform the attention function in parallel, yielding <i>d<sub>v</sub></i>-dimensional output values. These are concatenated and once again projected. We employ <i>h</i> = 8 parallel attention layers, or heads.</p>
            </div>
          </div>
          <div class="pdf-formula"><span class="tex" data-tex="\\mathrm{MultiHead}(Q,K,V)=\\mathrm{Concat}(\\mathrm{head}_1,\\ldots,\\mathrm{head}_h)\\,W^O"></span></div>
          <div class="pdf-formula"><span class="tex" data-tex="\\mathrm{head}_i=\\mathrm{Attention}(QW_i^Q,\\;KW_i^K,\\;VW_i^V)"></span></div>
        </article>
      </div>
      ${selectionPopover()}
    </main>
    ${convoPanel('paper')}
  </div>`
}

function screenNotes() {
  return `<div class="app">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({
        title: '温度与缩放',
        meta: '5 轮 · 2 分支',
        actions: `<button class="text-capsule is-on" id="notes-btn">${icon('note', 14)}<span>笔记</span></button>`,
        active: { inspector: false }
      })}
      <div class="content-scroll is-dimmed">
        <div class="reading-col">
          <div class="round">
            ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。')}
            <div class="answer-wrap">${answerBody('none')}</div>
          </div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ ctx: '18%' })}
      </div>
      <section class="note-card">
        <header class="note-head">
          <span class="note-title">笔记</span>
          <div class="segmented segmented-sm"><button class="seg is-on">本对话</button><button class="seg">全部</button></div>
          <button class="icon-btn icon-btn-xs" aria-label="关闭笔记">${icon('close', 13)}</button>
        </header>
        <div class="note-list">
          <article class="note is-selected">
            <div class="note-meta"><span>温度与缩放</span><span>12月10日</span></div>
            <p>除以 √d_k 只改尺度，<mark data-c="yellow">不改排序</mark></p>
          </article>
          <article class="note">
            <div class="note-meta"><span>分支</span><span>12月10日</span></div>
            <p>温度 0 在实现里是极小值，不是真的 0</p>
          </article>
          <article class="note">
            <div class="note-meta"><span>LayerNorm 的位置</span><span>12月8日</span></div>
            <p>Pre-LN：残差路径上没有归一化，梯度直通</p>
          </article>
        </div>
        <footer class="note-foot">
          <button class="text-btn">${icon('plus', 12)} 新建笔记</button>
          <span class="note-saved">3 条</span>
        </footer>
        <span class="arrow arrow-up"></span>
      </section>
    </main>
  </div>`
}

function screenSearch() {
  return `<div class="app is-scrimmed">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({ title: '温度与缩放' })}
      <div class="content-scroll">
        <div class="reading-col">
          ${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？')}
          <div class="answer answer-short"><p>缩放和温度作用的位置不同。温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。</p></div>
        </div>
      </div>
      <div class="composer-dock">
        ${composer({ ctx: '18%' })}
      </div>
    </main>
    <div class="scrim"></div>
    <div class="palette" id="palette">
      <div class="palette-search">
        ${icon('search', 17)}
        <span class="palette-query">温度</span><span class="caret"></span>
        <span class="palette-esc">esc</span>
      </div>
      <div class="palette-results">
        <div class="result-group">对话</div>
        <button class="result is-selected">
          ${icon('bubble', 15)}
          <span class="result-main"><span class="result-title">温度与缩放</span><span class="result-sub">命中标题</span></span>
          <span class="result-kbd">↩</span>
        </button>
        <button class="result">
          ${icon('bubble', 15)}
          <span class="result-main"><span class="result-title">为什么除以 √d_k</span><span class="result-sub" data-ellipsis>……<mark class="hit">温度</mark>改的是分布的陡峭程度……</span></span>
        </button>
        <div class="result-group">项目文件</div>
        <button class="result">
          ${icon('doc', 15)}
          <span class="result-main"><span class="result-title">notes.md</span></span>
          <span class="result-trail">Transformer 精读</span>
        </button>
        <div class="result-group">命令</div>
        <button class="result">
          ${icon('compose', 15)}
          <span class="result-main"><span class="result-title">新建对话</span></span>
          <span class="result-kbd">⌘N</span>
        </button>
        <button class="result">
          ${icon('moon', 15)}
          <span class="result-main"><span class="result-title">切换主题</span></span>
        </button>
        <button class="result">
          ${icon('gear', 15)}
          <span class="result-main"><span class="result-title">打开设置</span></span>
          <span class="result-kbd">⌘,</span>
        </button>
      </div>
      <footer class="palette-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>↩</kbd> 打开</span>
        <span><kbd>esc</kbd> 关闭</span>
      </footer>
    </div>
  </div>`
}

/* ── controls gallery (screen 11, not one of the ten) ────────────────── */

function screenControls() {
  const sw = (on, dis = false) =>
    `<button class="switch${on ? ' is-on' : ''}${dis ? ' is-disabled' : ''}" role="switch" aria-checked="${on}"><i></i></button>`
  return `<div class="app">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({ title: '控件', meta: '浅色与深色共用一套状态' })}
      <div class="controls-scroll">
        <div class="controls-grid">
          <section class="group">
            <h2 class="group-title">按钮</h2>
            <div class="card controls-card">
              ${[
                ['默认', '<button class="btn btn-primary">发送</button><button class="btn btn-secondary">复制</button><button class="btn btn-quiet">更多</button>'],
                ['悬停', '<button class="btn btn-primary is-hover">发送</button><button class="btn btn-secondary is-hover">复制</button><button class="btn btn-quiet is-hover">更多</button>'],
                ['按下', '<button class="btn btn-primary is-press">发送</button><button class="btn btn-secondary is-press">复制</button><button class="btn btn-quiet is-press">更多</button>'],
                ['焦点', '<button class="btn btn-primary is-focus">发送</button><button class="btn btn-secondary is-focus">复制</button><button class="btn btn-quiet is-focus">更多</button>'],
                ['禁用', '<button class="btn btn-primary" disabled>发送</button><button class="btn btn-secondary" disabled>复制</button><button class="btn btn-quiet" disabled>更多</button>']
              ].map(([label, body]) => `<div class="ctl-row"><span class="ctl-label">${label}</span><div class="ctl-set">${body}</div></div>`).join('')}
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">选择</h2>
            <div class="card controls-card">
              <div class="ctl-row"><span class="ctl-label">分段</span><div class="segmented"><button class="seg is-on">分支</button><button class="seg">笔记</button></div></div>
              <div class="ctl-row"><span class="ctl-label">分段悬停</span><div class="segmented"><button class="seg is-hover">分支</button><button class="seg is-on">笔记</button></div></div>
              <div class="ctl-row"><span class="ctl-label">开关</span><div class="ctl-set">${sw(true)}${sw(false)}${sw(true, true)}</div></div>
              <div class="ctl-row"><span class="ctl-label">弹出按钮</span><div class="ctl-set"><button class="popup-btn">跟随系统${icon('updown', 9)}</button><button class="popup-btn is-open">标准 700${icon('updown', 9)}</button></div></div>
              <div class="ctl-row"><span class="ctl-label">步进</span><div class="stepper"><button>${icon('minus', 11)}</button><button>${icon('plus', 11)}</button></div></div>
              <div class="ctl-row"><span class="ctl-label">复选 / 单选</span><div class="ctl-set"><span class="checkbox is-on">${icon('check', 11)}</span><span class="checkbox"></span><span class="radio is-on"></span><span class="radio"></span></div></div>
              <div class="ctl-row"><span class="ctl-label">滑块</span><div class="slider"><i style="--v:64%"><b></b></i></div></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">输入</h2>
            <div class="card controls-card">
              <div class="ctl-row"><span class="ctl-label">默认</span><div class="field">glm-4.6</div></div>
              <div class="ctl-row"><span class="ctl-label">焦点</span><div class="field is-focus">sk-ant-••••••••</div></div>
              <div class="ctl-row"><span class="ctl-label">错误</span><div class="field is-error">sk-or-••••</div></div>
              <div class="ctl-row"><span class="ctl-label">禁用</span><div class="field is-disabled">不可用</div></div>
              <div class="ctl-row"><span class="ctl-label">搜索</span><div class="search-field">${icon('search', 13)}<span>供应商</span></div></div>
              <div class="ctl-row"><span class="ctl-label">搜索焦点</span><div class="search-field is-focus">${icon('search', 13)}<span>搜索</span><span class="caret"></span></div></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">行与列表</h2>
            <div class="card list-card">
              <button class="demo-row"><span class="demo-dot"></span><span class="demo-title">默认行</span><span class="demo-trail">28</span></button>
              <button class="demo-row is-hover"><span class="demo-dot"></span><span class="demo-title">悬停行</span><span class="demo-trail">28</span></button>
              <button class="demo-row is-selected"><span class="demo-dot"></span><span class="demo-title">选中行</span><span class="demo-trail">28</span></button>
              <button class="demo-row is-disabled"><span class="demo-dot"></span><span class="demo-title">禁用行</span><span class="demo-trail">28</span></button>
              <div class="demo-row is-current"><span class="demo-dot"></span><span class="demo-title">当前行</span><span class="demo-trail">${icon('check', 12)}</span></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">状态</h2>
            <div class="card controls-card">
              <div class="ctl-row"><span class="ctl-label">状态</span><div class="ctl-set"><span class="badge is-ok">已保存</span><span class="badge is-modified">已修改</span><span class="badge is-error">Key 不可用</span></div></div>
              <div class="ctl-row"><span class="ctl-label">读取</span><div class="ctl-set"><span class="spinner"></span><span class="badge">attention.pdf 读取中</span></div></div>
              <div class="ctl-row"><span class="ctl-label">进度</span><div class="progress"><i style="--p:38%"></i></div></div>
              <div class="ctl-row"><span class="ctl-label">提示</span><div class="tooltip-demo">已复制<span class="tooltip-arrow"></span></div></div>
              <div class="ctl-row"><span class="ctl-label">危险</span><div class="ctl-set"><button class="btn btn-danger">删除</button><button class="btn btn-danger-quiet">清空</button></div></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">工具栏</h2>
            <div class="card controls-card">
              <div class="ctl-row"><span class="ctl-label">胶囊</span><div class="capsule-group"><button class="cap-btn">${icon('plus', 16)}</button><button class="cap-btn">${icon('sidebarLeft', 16)}</button><button class="cap-btn is-on">${icon('sidebarRight', 16)}</button><span class="cap-sep"></span><button class="cap-btn">${icon('ellipsis', 16)}</button></div></div>
              <div class="ctl-row"><span class="ctl-label">文字胶囊</span><div class="ctl-set"><button class="text-capsule">${icon('branch', 14)}<span>2 分支</span></button><button class="text-capsule is-on">${icon('note', 14)}<span>笔记</span></button></div></div>
              <div class="ctl-row"><span class="ctl-label">图标按钮</span><div class="ctl-set"><button class="icon-btn" aria-label="复制">${icon('copy', 15)}</button><button class="icon-btn is-hover" aria-label="笔记">${icon('note', 15)}</button><button class="icon-btn is-on" aria-label="收藏">${icon('bookmark', 15)}</button><button class="icon-btn" aria-label="删除" disabled>${icon('trash', 15)}</button></div></div>
              <div class="ctl-row"><span class="ctl-label">发送</span><div class="ctl-set"><button class="send-btn">${icon('send', 15)}</button><button class="send-btn is-stop">${icon('stop', 15)}</button></div></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">菜单与弹出层</h2>
            <div class="card menu-demo">
              <button class="menu-item"><span class="menu-text"><span class="menu-name">默认项</span></span><span class="menu-kbd">⌘1</span></button>
              <button class="menu-item is-hover"><span class="menu-text"><span class="menu-name">悬停项</span></span><span class="menu-kbd">⌘2</span></button>
              <button class="menu-item is-selected"><span class="menu-check">${icon('check', 13)}</span><span class="menu-text"><span class="menu-name">选中项</span><span class="menu-sub">claude-opus</span></span></button>
              <div class="menu-sep"></div>
              <button class="menu-item is-danger"><span class="menu-text"><span class="menu-name">危险项</span></span><span class="menu-kbd">⌫</span></button>
              <div class="demo-pop"><button class="popup-btn is-open">主思考${icon('updown', 9)}</button><span class="pop-note">弹出按钮打开</span></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">尺寸</h2>
            <div class="card controls-card size-card">
              <div class="size-row"><span>工具栏</span><b>52</b></div>
              <div class="size-row"><span>侧栏行</span><b>28</b></div>
              <div class="size-row"><span>常规控件</span><b>28</b></div>
              <div class="size-row"><span>小控件</span><b>22</b></div>
              <div class="size-row"><span>分组框圆角</span><b>10</b></div>
              <div class="size-row"><span>菜单行</span><b>28</b></div>
            </div>
          </section>
          <section class="group">
            <h2 class="group-title">排版</h2>
            <div class="card controls-card type-card">
              <div class="type-row"><span class="type-name">largeTitle 26</span><span class="type-large">温度与缩放</span></div>
              <div class="type-row"><span class="type-name">title1 22</span><span class="type-title1">温度与缩放</span></div>
              <div class="type-row"><span class="type-name">body 13</span><span class="type-body">温度改的是分布的陡峭程度。</span></div>
              <div class="type-row"><span class="type-name">callout 12</span><span class="type-callout">继承 10 条消息 · 缓存 81%</span></div>
              <div class="type-row"><span class="type-name">mono 12</span><span class="type-mono">scores = q @ k.T / √d_k</span></div>
            </div>
          </section>
        </div>
      </div>
    </main>
  </div>`
}

/* ── settings (sheet, six pages) ─────────────────────────────────────── */

const SIDE_PAGES = [
  ['模型预设', 'sliders', 'var(--sys-blue)'],
  ['供应商', 'server', 'var(--sys-purple)'],
  ['指令', 'type', 'var(--sys-orange)'],
  ['阅读', 'book', 'var(--sys-green)'],
  ['用量', 'chart', 'var(--sys-teal)'],
  ['数据', 'drive', 'var(--sys-gray)']
]

function settingsSide(page) {
  return `<aside class="set-side">
    <div class="set-side-head">
      <div class="search-field">${icon('search', 13)}<span>搜索</span></div>
      <button class="icon-btn icon-btn-sm" aria-label="关闭设置">${icon('close', 13)}</button>
    </div>
    <nav class="set-nav">
      ${SIDE_PAGES.map(
        ([name, ic, color]) => `<button class="set-nav-row${name === page ? ' is-active' : ''}" data-page="${name}">${tile(color, ic)}<span>${name}</span></button>`
      ).join('')}
    </nav>

  </aside>`
}

const srow = (label, control, note = '') =>
  `<div class="srow"><div class="srow-label">${label}${note ? `<span class="srow-note">${note}</span>` : ''}</div><div class="srow-control">${control}</div></div>`

const popup = (text, open = false) => `<button class="popup-btn${open ? ' is-open' : ''}">${text}${icon('updown', 9)}</button>`

function pagePresets() {
  return `
  <section class="group"><h2 class="group-title">默认</h2>
    <div class="card">
      ${srow('主对话', popup('主思考 · claude-opus'))}
      ${srow('分支与命名', popup('速答 · deepseek-chat'))}
      ${srow('权限模式', popup('工作区可改'))}
    </div>
  </section>
  <section class="group"><h2 class="group-title">预设</h2>
    <div class="card preset-list">
      <div class="preset open">
        <div class="preset-head"><span class="disclosure">${icon('chevronDown', 11)}</span><span class="preset-name">主思考</span><span class="badge">默认</span><span class="preset-model" data-ellipsis>Anthropic · claude-opus</span><button class="icon-btn icon-btn-xs" aria-label="删除预设">${icon('trash', 13)}</button></div>
        <div class="preset-fields">
          ${srow('名称', '<div class="field">主思考</div>')}
          ${srow('供应商', popup('Anthropic'))}
          ${srow('模型', popup('claude-opus'))}
          ${srow('温度', '<div class="temp"><div class="field field-num">1</div><div class="stepper"><button>' + icon('minus', 11) + '</button><button>' + icon('plus', 11) + '</button></div></div>')}
          ${srow('上下文上限（token）', '<div class="field field-num">按模型</div>')}
          ${srow('思考', '<div class="segmented segmented-sm"><button class="seg">关</button><button class="seg">低</button><button class="seg">中</button><button class="seg is-on">高</button></div>')}
        </div>
      </div>
      <div class="preset">
        <div class="preset-head"><span class="disclosure">${icon('chevronRight', 11)}</span><span class="preset-name">速答</span><span class="preset-model" data-ellipsis>DeepSeek · deepseek-chat</span><span class="preset-temp">温度 0.7</span><button class="icon-btn icon-btn-xs" aria-label="删除预设">${icon('trash', 13)}</button></div>
      </div>
      <div class="preset">
        <div class="preset-head"><span class="disclosure">${icon('chevronRight', 11)}</span><span class="preset-name">精读</span><span class="preset-model" data-ellipsis>Anthropic · claude-sonnet</span><span class="preset-temp">温度 0.3</span><button class="icon-btn icon-btn-xs" aria-label="删除预设">${icon('trash', 13)}</button></div>
      </div>
      <div class="card-foot"><button class="text-btn">${icon('plus', 12)} 添加预设</button><span class="srow-note">3 个预设</span></div>
    </div>
  </section>`
}

function pageProviders() {
  return `
  <section class="group">
    <div class="card provider-list">
      <div class="provider open">
        <div class="provider-head"><span class="provider-mark" style="--tile:var(--sys-purple)">${icon('server', 13)}</span><span class="provider-name">Anthropic</span><span class="badge is-ok">${icon('check', 10)}已连接</span><span class="provider-meta">3 个模型</span><button class="icon-btn icon-btn-xs" aria-label="更多">${icon('ellipsis', 13)}</button></div>
        <div class="provider-fields">
          ${srow('名称', '<div class="field">Anthropic</div>')}
          ${srow('协议', popup('Anthropic'))}
          ${srow('地址', '<div class="field field-mono">https://api.anthropic.com</div>')}
          ${srow('API Key', '<div class="field field-mono">sk-ant-••••••••3f2a</div>')}
          ${srow('零数据保留', '<button class="switch is-on" role="switch" aria-checked="true"><i></i></button>')}
        </div>
      </div>
      <div class="provider">
        <div class="provider-head"><span class="provider-mark" style="--tile:var(--sys-blue)">${icon('server', 13)}</span><span class="provider-name">DeepSeek</span><span class="badge is-ok">${icon('check', 10)}已连接</span><span class="provider-meta">2 个模型</span><button class="icon-btn icon-btn-xs" aria-label="更多">${icon('ellipsis', 13)}</button></div>
      </div>
      <div class="provider is-error">
        <div class="provider-head"><span class="provider-mark" style="--tile:var(--sys-orange)">${icon('server', 13)}</span><span class="provider-name">OpenRouter</span><span class="badge is-error">Key 不可用</span><span class="provider-meta">更新 Key</span><button class="icon-btn icon-btn-xs" aria-label="更多">${icon('ellipsis', 13)}</button></div>
      </div>
      <div class="card-foot"><button class="text-btn">${icon('plus', 12)} 添加供应商</button><span class="srow-note">3 个供应商</span></div>
    </div>
  </section>
  <section class="group"><h2 class="group-title">高级</h2>
    <div class="card">
      ${srow('请求超时', '<div class="temp"><div class="field field-num">60</div><span class="srow-note">秒</span></div>')}
      ${srow('代理', '<div class="segmented"><button class="seg">不使用</button><button class="seg is-on">系统代理</button><button class="seg">自定义</button></div>')}
      ${srow('模型能力缓存', '<span class="srow-data">12 条 · 4 KB</span><button class="btn btn-secondary btn-sm">清除缓存</button>')}
    </div>
  </section>`
}

const PROMPT_MAIN = `你是坐在读者身边的一位导师。读者正在读论文、写论文，随时会停下来问你。
讲解先定一条主线，从具体的例子讲起；宁可讲少讲透，不跳步，不堆术语。
涉及论文、实验和数据时给出处，把事实和推断分开说。不知道就说不知道，不编造引用。`

const PROMPT_BRANCH = `分支里的追问不打断主线。回答要短，先回答被问的那一点，再补一句它和上文的关系。
公式用 $…$ 排出来，不要重复主线已经讲过的内容。`

function promptSlot(title, tag, tagClass, tokens, text, action, disabled = false) {
  return `<section class="prompt-slot">
    <div class="slot-head"><h3>${title}</h3><span class="badge ${tagClass}">${tag}</span><span class="slot-count">约 ${tokens} token</span><button class="btn btn-quiet btn-sm"${disabled ? ' disabled' : ''}>${icon('restore', 12)}${action}</button></div>
    <div class="prompt-box">${text}</div>
  </section>`
}

function pageInstruction() {
  return `
  <section class="group">
    ${promptSlot('主对话', '内置', '', '780', PROMPT_MAIN, '恢复内置', true)}
    ${promptSlot('分支', '已修改', 'is-modified', '212', PROMPT_BRANCH, '恢复内置')}
    ${promptSlot('命名', '内置', '', '146', '为对话起一个 2–6 个字的中文标题，只输出标题，不加标点。\n\n优先用读者提问里的名词，不用动词开头。同一个项目里的标题不要重名。', '恢复内置', true)}
    ${promptSlot('翻译', '有新的内置版本', 'is-new', '264', '把选中的英文段落译成中文。术语第一次出现时在括号里保留英文原文。\n\n保持公式、变量名和引用编号不变；段落数与原文一致。', '改用内置')}
    <p class="group-footnote">翻译 · 内置版本 3</p>
  </section>
`
}

function pageReading() {
  return `
  <section class="group"><h2 class="group-title">正文</h2>
    <div class="card">
      ${srow('外观', '<div class="segmented"><button class="seg">' + icon('monitor', 12) + '跟随系统</button><button class="seg is-on">' + icon('sun', 12) + '浅色</button><button class="seg">' + icon('moon', 12) + '深色</button></div>')}
      ${srow('字体', popup('系统字体'))}
      ${srow('字号', '<div class="segmented"><button class="seg">小</button><button class="seg is-on">标准</button><button class="seg">大</button><button class="seg">更大</button></div>')}
      ${srow('行距', '<div class="segmented"><button class="seg">紧</button><button class="seg is-on">标准</button><button class="seg">松</button></div>')}
      ${srow('栏宽', popup('标准 700'))}
    </div>
  </section>
  <section class="group"><h2 class="group-title">预览</h2>
    <div class="card preview-card">
      <p>梯度下降每次只沿着最陡的方向走一小步：<span class="tex" data-tex="\\theta \\leftarrow \\theta - \\eta \\nabla L(\\theta)"></span>，其中 <span class="tex" data-tex="\\eta"></span> 是步长。</p>
      <p>步长太大，会跨过谷底来回震荡；太小，又要在原地挪很久。实际用的是 <code>1e-3</code> 这种量级，再配合学习率衰减。</p>
      <p>设 q、k 的每一维独立、均值 0、方差 1，则点积 <span class="tex" data-tex="q\\cdot k=\\sum_{i=1}^{d_k} q_i k_i"></span> 的方差是 <span class="tex" data-tex="d_k"></span>。除以 <span class="tex" data-tex="\\sqrt{d_k}"></span> 后方差回到 1。</p>
    </div>
  </section>
  <section class="group"><h2 class="group-title">论文</h2>
    <div class="card">
      ${srow('MinerU key', '<div class="field field-mono">sk-min••••••7c1</div><span class="badge is-ok">已保存</span>')}
      ${srow('供应商', popup('DeepSeek'))}
      ${srow('翻译模型', popup('deepseek-chat'))}
    </div>
  </section>`
}

const USAGE = (() => {
  const cached = [42, 61, 55, 78, 66, 40, 52, 70, 84, 62, 48, 58, 74, 90, 68, 46, 57, 72, 88, 64, 50, 59, 76, 92, 70, 54, 63, 80, 96, 72]
  const write = [6, 9, 7, 11, 8, 5, 7, 10, 12, 8, 6, 8, 11, 13, 9, 6, 8, 10, 12, 9, 7, 8, 11, 13, 10, 7, 9, 12, 14, 10]
  const fresh = [18, 24, 21, 30, 26, 16, 20, 27, 33, 25, 19, 23, 29, 35, 27, 18, 22, 28, 34, 25, 20, 24, 30, 36, 28, 21, 25, 32, 38, 29]
  const hit = [70, 64, 68, 74, 71, 66, 72, 76, 69, 73, 67, 70, 75, 78, 72, 68, 71, 74, 77, 73, 69, 72, 75, 79, 74, 71, 73, 76, 80, 76]
  return { cached, write, fresh, hit }
})()

function usageChart() {
  const W = 660
  const H = 188
  const left = 8
  const bottom = 158
  const bw = 14
  const gap = (W - 20 - 30 * bw) / 29
  const max = 160
  const bars = []
  for (let i = 0; i < 30; i++) {
    const x = left + i * (bw + gap)
    let y = bottom
    const c = (USAGE.cached[i] / max) * 126
    const w = (USAGE.write[i] / max) * 126
    const f = (USAGE.fresh[i] / max) * 126
    bars.push(`<rect x="${x.toFixed(2)}" y="${(y - c).toFixed(1)}" width="${bw}" height="${c.toFixed(1)}" class="bar-cached"/>`)
    y -= c
    bars.push(`<rect x="${x.toFixed(2)}" y="${(y - w).toFixed(1)}" width="${bw}" height="${w.toFixed(1)}" class="bar-write"/>`)
    y -= w
    bars.push(`<rect x="${x.toFixed(2)}" y="${(y - f).toFixed(1)}" width="${bw}" height="${f.toFixed(1)}" class="bar-fresh"/>`)
  }
  const pts = USAGE.hit
    .map((v, i) => {
      const x = left + i * (bw + gap) + bw / 2
      const y = bottom - ((v - 40) / 60) * 126
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return `<div class="chart-wrap">
    <svg class="usage-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="每日 token 与缓存命中率">
      ${[0, 1, 2, 3].map((g) => `<line x1="0" y1="${(bottom - g * 42).toFixed(1)}" x2="${W}" y2="${(bottom - g * 42).toFixed(1)}" class="grid-line"/>`).join('')}
      ${bars.join('')}
      <polyline points="${pts}" class="hit-line"/>
      ${USAGE.hit.map((v, i) => {
        if (i % 5 !== 4) return ''
        const x = left + i * (bw + gap) + bw / 2
        const y = bottom - ((v - 40) / 60) * 126
        return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.2" class="hit-dot"/>`
      }).join('')}
      <text x="0" y="180" class="chart-axis-label">11/17</text>
      <text x="300" y="180" class="chart-axis-label">11/30</text>
      <text x="610" y="180" class="chart-axis-label">12/16</text>
      <text x="652" y="16" text-anchor="end" class="chart-axis-label">100%</text>
      <text x="652" y="62" text-anchor="end" class="chart-axis-label">70%</text>
    </svg>
    <div class="legend">
      <span><i class="sw-cached"></i>缓存读取</span>
      <span><i class="sw-write"></i>写入缓存</span>
      <span><i class="sw-fresh"></i>新输入</span>
      <span><i class="sw-line"></i>缓存命中率</span>
    </div>
  </div>`
}

function pageUsage() {
  return `
  <section class="group"><div class="usage-head"><span class="srow-note">统计范围</span>
    <div class="segmented"><button class="seg">近 7 天</button><button class="seg is-on">近 30 天</button><button class="seg">全部</button></div></div>
    <div class="stat-grid">
      <div class="stat"><span class="stat-label">总输入</span><span class="stat-value">2.41M</span></div>
      <div class="stat"><span class="stat-label">总输出</span><span class="stat-value">318K</span></div>
      <div class="stat"><span class="stat-label">缓存命中率</span><span class="stat-value">81<span class="stat-unit">%</span></span></div>
      <div class="stat"><span class="stat-label">回答次数</span><span class="stat-value">412</span></div>
    </div>
  </section>
  <section class="group"><h2 class="group-title">每日 token</h2>
    <div class="card chart-card">${usageChart()}</div>
  </section>
  <section class="group"><h2 class="group-title">按模型</h2>
    <div class="card model-table">
      <div class="model-row model-header"><span>模型</span><span>回答</span><span>输入</span><span>输出</span><span>占比</span></div>
      <div class="model-row"><span class="model-name">claude-opus</span><span>251</span><span>1.46M</span><span>194K</span><span class="model-share"><i style="--p:61%"></i><b>61%</b></span></div>
      <div class="model-row"><span class="model-name">deepseek-chat</span><span>132</span><span>762K</span><span>101K</span><span class="model-share"><i style="--p:32%"></i><b>32%</b></span></div>
      <div class="model-row"><span class="model-name">claude-sonnet</span><span>29</span><span>188K</span><span>23K</span><span class="model-share"><i style="--p:7%"></i><b>7%</b></span></div>
    </div>
    <div class="card-foot card-foot-row"><span class="srow-note">本地缓存 · 12 条 · 4 KB</span><button class="btn btn-secondary btn-sm">清除能力缓存</button></div>
  </section>
`
}

function pageData() {
  return `
  <section class="group"><h2 class="group-title">存储</h2>
    <div class="card">
      <div class="srow"><div class="srow-label">数据文件夹<span class="data-path">~/Library/Application Support/旁问</span></div><div class="srow-control"><button class="btn btn-secondary btn-sm">${icon('external', 12)}在 Finder 中显示</button></div></div>
      ${srow('会话文件', '<span class="srow-data">128 场 · 14.2 MB</span><button class="btn btn-secondary btn-sm">' + icon('export', 12) + '导出全部</button><button class="btn btn-secondary btn-sm">' + icon('restore', 12) + '导入备份</button>')}
      ${srow('附件', '<span class="srow-data">37 个 · 82 MB</span>')}
      ${srow('模型能力缓存', '<span class="srow-data">12 条 · 4 KB</span><button class="btn btn-secondary btn-sm">清除缓存</button>')}
      ${srow('日志', '<button class="btn btn-secondary btn-sm">' + icon('folder', 12) + '打开日志文件夹</button>')}
    </div>
    <div class="storage">
      <div class="storage-bar"><i class="st-conv" style="--w:14.8%"></i><i class="st-attach" style="--w:85.2%"></i></div>
      <div class="storage-legend"><span><i class="st-conv"></i>会话 14.2 MB</span><span><i class="st-attach"></i>附件 82 MB</span><b>96.2 MB</b></div>
    </div>
  </section>
  <section class="group"><h2 class="group-title">危险</h2>
    <div class="card">
      <div class="srow is-danger"><div class="srow-label">清空全部对话<span class="srow-note">128 场 · 不能撤销</span></div><div class="srow-control"><button class="btn btn-danger-quiet btn-sm">${icon('trash', 12)}清空全部</button></div></div>
    </div>
  </section>
  <section class="group"><h2 class="group-title">关于</h2>
    <div class="card about-card">
      <div class="app-mark" aria-hidden="true"><span></span><i></i></div>
      <div class="about-main"><span class="about-name">旁问</span><span class="srow-data">0.1.3 · Electron 40.1.0 · darwin arm64</span></div>
      <button class="btn btn-secondary btn-sm">${icon('restore', 12)}检查更新</button>
    </div>
  </section>`
}

const PAGES = {
  模型预设: pagePresets,
  供应商: pageProviders,
  指令: pageInstruction,
  阅读: pageReading,
  用量: pageUsage,
  数据: pageData
}

function settingsSheet(page) {
  return `<div class="sheet-scrim"></div>
  <section class="sheet" id="settings-sheet" data-page="${page}">
    ${settingsSide(page)}
    <div class="sheet-main">
      <header class="sheet-titlebar">
        <h1 class="sheet-title">${page}</h1>
        <div class="sheet-title-actions"><button class="icon-btn icon-btn-sm" aria-label="关闭设置">${icon('close', 14)}</button></div>
      </header>
      <div class="sheet-scroll" id="sheet-scroll">${PAGES[page]()}</div>
    </div>
  </section>`
}

function screenSettings(page) {
  return `<div class="app is-sheeted">
    ${sidebar('温度与缩放')}
    <main class="content">
      ${toolbar({ title: '温度与缩放' })}
      <div class="content-scroll"><div class="reading-col">${userBubble('既然缩放能稳定 softmax，为什么一定要除以 √d_k？')}<div class="answer answer-short"><p>缩放和温度作用的位置不同。</p></div></div></div>
      <div class="composer-dock">${composer({})}</div>
    </main>
    ${settingsSheet(page)}
  </div>`
}

/* ── state + render ──────────────────────────────────────────────────── */

const SCREENS = {
  1: 'empty',
  2: 'conversation',
  3: 'branch',
  4: 'streaming',
  5: 'menu-preset',
  '5a': 'menu-preset',
  '5b': 'menu-context',
  6: 'file',
  7: 'pdf',
  8: 'notes',
  9: 'settings',
  10: 'search',
  11: 'controls'
}

const params = new URLSearchParams(location.search)
const PAGE_ALIASES = {
  presets: '模型预设',
  providers: '供应商',
  instructions: '指令',
  reading: '阅读',
  usage: '用量',
  data: '数据'
}
const state = {
  screen: SCREENS[params.get('screen')] || params.get('screen') || 'conversation',
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  accent: params.get('accent') === 'purple' ? 'purple' : 'blue',
  page: PAGE_ALIASES[params.get('page')] || params.get('page') || '模型预设',
  rm: params.get('rm') === '1',
  bar: params.get('bar') !== '0',
  motion: null
}
if (!PAGES[state.page]) state.page = '模型预设'

const root = document.getElementById('window')

function render() {
  document.documentElement.dataset.theme = state.theme
  document.documentElement.dataset.accent = state.accent
  document.documentElement.classList.toggle('rm', state.rm)
  document.querySelector('.desk').dataset.theme = state.theme
  document.body.classList.toggle('no-bar', !state.bar)

  const s = state.screen
  let html
  if (s === 'empty') html = screenEmpty()
  else if (s === 'conversation') html = screenConversation()
  else if (s === 'branch') html = screenBranch()
  else if (s === 'streaming') html = screenStreaming()
  else if (s === 'menu-preset') html = screenMenuPreset()
  else if (s === 'menu-context') html = screenMenuContext()
  else if (s === 'file') html = screenFile()
  else if (s === 'pdf') html = screenPdf()
  else if (s === 'notes') html = screenNotes()
  else if (s === 'settings') html = screenSettings(state.page)
  else if (s === 'search') html = screenSearch()
  else html = screenControls()

  root.innerHTML = html
  // Popovers live at window level: their coordinates are window coordinates and
  // the content column clips its own overflow.
  root.querySelectorAll('.popover, .palette, .scrim, .note-card').forEach((el) => root.appendChild(el))
  if (s === 'settings') root.classList.add('has-sheet')
  else root.classList.remove('has-sheet')

  typesetMath()
  positionOverlays()
  requestAnimationFrame(() => document.body.classList.add('painted'))
}

function typesetMath() {
  if (!window.katex) {
    document.querySelectorAll('.tex').forEach((el) => {
      el.textContent = (el.dataset.tex || '').replace(/\\sqrt\{([^}]*)\}/g, '√$1').replace(/\\[a-z]+/g, '')
    })
    return
  }
  document.querySelectorAll('.tex[data-tex]').forEach((el) => {
    try {
      katex.render(el.dataset.tex, el, { throwOnError: false, displayMode: false })
    } catch {
      el.textContent = el.dataset.tex
    }
  })
}

const rectOf = (el) => el.getBoundingClientRect()
const rel = (el) => {
  const w = rectOf(root)
  const r = rectOf(el)
  return { left: r.left - w.left, top: r.top - w.top, width: r.width, height: r.height, right: r.right - w.left, bottom: r.bottom - w.top }
}

function clampPopover(pop, left, top) {
  const wr = rectOf(root)
  const pr = rectOf(pop)
  const maxLeft = wr.width - pr.width - 8
  const maxTop = wr.height - pr.height - 8
  pop.style.left = `${Math.max(8, Math.min(left, maxLeft))}px`
  pop.style.top = `${Math.max(8, Math.min(top, maxTop))}px`
}

function arrowAt(pop, x, dir) {
  const arrow = pop.querySelector('.arrow')
  if (!arrow) return
  const pr = {
    left: pop.offsetLeft,
    top: pop.offsetTop,
    width: pop.offsetWidth,
    height: pop.offsetHeight
  }
  const vertical = dir === 'down' || dir === 'up'
  if (vertical) {
    const left = Math.max(14, Math.min(x - pr.left - 9, pr.width - 24))
    arrow.style.left = `${left}px`
    pop.style.transformOrigin = dir === 'up' ? `${left + 9}px 0` : `${left + 9}px 100%`
  } else {
    const top = Math.max(12, Math.min(x - pr.top - 9, pr.height - 24))
    arrow.style.top = `${top}px`
    pop.style.transformOrigin = `0 ${top + 9}px`
  }
}

function positionOverlays() {
  const preset = document.getElementById('preset-btn')
  const menu = document.getElementById('preset-menu')
  if (preset && menu) {
    const p = rel(preset)
    const m = rectOf(menu)
    const left = p.left + p.width / 2 - m.width / 2 + 14
    const top = p.top - m.height - 10
    clampPopover(menu, left, top)
    arrowAt(menu, p.left + p.width / 2, 'down')
  }

  const target = document.getElementById('selection-target')
  const sel = document.getElementById('selection-pop')
  if (target && sel) {
    const t = rel(target)
    const m = rectOf(sel)
    const arrow = sel.querySelector('.arrow')
    arrow.className = 'arrow arrow-down'
    arrow.style.top = ''
    clampPopover(sel, t.left + t.width / 2 - m.width / 2, t.top - m.height - 9)
    arrowAt(sel, t.left + t.width / 2, 'down')
  }

  const pdfSel = document.getElementById('pdf-selected')
  const pdfSelPop = document.getElementById('selection-pop')
  if (pdfSel && pdfSelPop) {
    const t = rel(pdfSel)
    const m = rectOf(pdfSelPop)
    const arrow = pdfSelPop.querySelector('.arrow')
    // The paper column has no room above the selection: place the toolbar
    // below it, in the 44px reserved by .pdf-sel-p, pointing up.
    arrow.className = 'arrow arrow-up'
    arrow.style.top = ''
    clampPopover(pdfSelPop, t.left + t.width / 2 - m.width / 2, t.bottom + 9)
    arrowAt(pdfSelPop, t.left + t.width / 2, 'up')
  }

  const ctxRow = document.querySelector('.side-row.is-target')
  const ctx = document.getElementById('ctx-menu')
  if (ctxRow && ctx) {
    const r = rel(ctxRow)
    clampPopover(ctx, r.left + 184, r.top + 14)
    const sub = document.getElementById('submenu')
    if (sub) {
      const move = document.getElementById('move-item')
      const mr = rel(move)
      clampPopover(sub, rectOf(ctx).right + 4, mr.top - 3)
    }
  }

  const notesBtn = document.getElementById('notes-btn')
  const noteCard = document.querySelector('.note-card')
  if (notesBtn && noteCard) {
    const t = rel(notesBtn)
    noteCard.style.left = `${1360 - 20 - noteCard.offsetWidth}px`
    noteCard.style.top = `${t.bottom + 8}px`
    arrowAt(noteCard, t.left + t.width / 2, 'up')
  }

  const sheet = document.getElementById('settings-sheet')
  if (sheet) {
    // static sheet position: centred, below the toolbar
    sheet.style.left = `${(1360 - sheet.offsetWidth) / 2}px`
    sheet.style.top = `${74}px`
    const side = sheet.querySelector('.set-side')
    const active = sheet.querySelector('.set-nav-row.is-active')
    if (side && active) {
      // the selected row is what the eye should land on: keep it in view
      side.scrollTop = 0
    }
  }
}

/* ── motion ──────────────────────────────────────────────────────────── */

const MOTIONS = ['branch', 'preset', 'settings-page', 'streaming', 'selection', 'palette']

function playMotion(name, freeze = null) {
  root.classList.remove(...MOTIONS.map((m) => `m-${m}`), 'is-frozen')
  if (name === 'branch' && state.screen !== 'branch') {
    state.screen = 'branch'
    render()
  }
  if (name === 'preset' && state.screen !== 'menu-preset') {
    state.screen = 'menu-preset'
    render()
  }
  if (name === 'selection' && state.screen !== 'conversation') {
    state.screen = 'conversation'
    render()
  }
  if (name === 'palette' && state.screen !== 'search') {
    state.screen = 'search'
    render()
  }
  if (name === 'settings-page' && state.screen !== 'settings') {
    state.screen = 'settings'
    render()
  }
  if (name === 'streaming' && state.screen !== 'streaming') {
    state.screen = 'streaming'
    render()
  }
  void root.offsetWidth
  root.classList.add(`m-${name}`)
  if (freeze != null) {
    root.classList.add('is-frozen')
    root.style.setProperty('--freeze', `${freeze}`)
  } else {
    root.style.removeProperty('--freeze')
  }
  return true
}

/* ── audits ──────────────────────────────────────────────────────────── */

function parseColor(text) {
  const s = text.trim()
  if (s.startsWith('#')) {
    const h = s.slice(1)
    const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
    return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16), 1]
  }
  const m = s.match(/rgba?\(([^)]+)\)/)
  if (!m) return [0, 0, 0, 1]
  const p = m[1].split(',').map((v) => parseFloat(v))
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
}

const composite = (fg, bg) => {
  const a = fg[3]
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
}

function luminance(c) {
  const f = (v) => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
}

function ratio(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function token(name) {
  const probe = document.createElement('span')
  probe.style.color = `var(${name})`
  probe.style.display = 'none'
  root.appendChild(probe)
  const c = parseColor(getComputedStyle(probe).color)
  probe.remove()
  return c
}

function contrastAudit() {
  const surfaces = [
    ['正文', '--surface'],
    ['分组框', '--card'],
    ['侧栏', '--glass-solid']
  ]
  const inks = [
    ['正文', '--label', 4.5],
    ['次要', '--label-2', 4.5],
    ['弱化', '--label-3', 3]
  ]
  const rows = []
  for (const [sn, sv] of surfaces) {
    for (const [tn, tv, need] of inks) {
      let bg = token(sv)
      if (sv === '--glass-solid') bg = token('--glass-solid')
      const fg = token(tv)
      const r = ratio(composite(fg, bg), bg)
      rows.push({ theme: state.theme, surface: sn, pair: tn, ratio: Number(r.toFixed(2)), required: need, pass: r >= need })
    }
  }
  return rows
}

function overflowAudit() {
  const wr = rectOf(root)
  const bad = []
  const skip = new Set(['desk-glow'])
  root.querySelectorAll('*').forEach((el) => {
    if (skip.has(el.className)) return
    // KaTeX's stretchy radical is a 400em SVG path scaled by CSS; its layout
    // box is enormous by design and says nothing about the window.
    if (el.closest('.katex')) return
    const cs = getComputedStyle(el)
    if (cs.position === 'fixed') return
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return
    if (r.left < wr.left - 1 || r.right > wr.right + 1 || r.top < wr.top - 1 || r.bottom > wr.bottom + 1) {
      const name = el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName
      bad.push(`${name} 越出窗口 (${Math.round(r.left - wr.left)},${Math.round(r.top - wr.top)},${Math.round(r.right - wr.left)},${Math.round(r.bottom - wr.top)})`)
    }
  })
  const scroll = root.querySelector('.content-scroll, .sheet-scroll, .controls-scroll')
  if (scroll && scroll.scrollWidth > scroll.clientWidth + 1) bad.push(`${scroll.className} 横向溢出 ${scroll.scrollWidth}/${scroll.clientWidth}`)
  const sheetScroll = root.querySelector('.sheet-scroll')
  if (sheetScroll && sheetScroll.scrollWidth > sheetScroll.clientWidth + 1) bad.push(`设置内容横向溢出 ${sheetScroll.scrollWidth}/${sheetScroll.clientWidth}`)
  if (document.documentElement.scrollWidth > 1440) bad.push(`页面横向溢出 ${document.documentElement.scrollWidth}`)
  return [...new Set(bad)]
}

function ellipsisAudit() {
  const bad = []
  root.querySelectorAll('[data-ellipsis]').forEach((el) => {
    const cs = getComputedStyle(el)
    const clamped = cs.textOverflow === 'ellipsis' && cs.overflow !== 'visible'
    if (!clamped) bad.push(`${el.className}: 没有省略号`)
  })
  // A one-line label that is actually clipped must end in an ellipsis, even if
  // nobody marked it with data-ellipsis.
  root.querySelectorAll('span, button, a, div, h1, h2, h3, p').forEach((el) => {
    const cs = getComputedStyle(el)
    if (cs.whiteSpace !== 'nowrap' || cs.overflowX === 'visible') return
    if (el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis') {
      const name = typeof el.className === 'string' && el.className ? el.className.split(' ')[0] : el.tagName
      bad.push(`${name}: 截断没有省略号 (${el.scrollWidth}/${el.clientWidth})`)
    }
  })
  return [...new Set(bad)]
}

function geometryAudit() {
  const out = { window: rel(root), viewport: { width: innerWidth, height: innerHeight } }
  const q = (sel) => root.querySelector(sel)
  const box = (sel) => {
    const el = q(sel)
    return el ? rel(el) : null
  }
  out.sidebar = box('.sidebar')
  out.content = box('.content')
  out.inspector = box('.inspector')
  out.toolbar = box('.toolbar')
  out.row = box('.side-row')
  out.group = null
  const group = q('.group .card')
  if (group) out.group = { ...rel(group), radius: getComputedStyle(group).borderRadius }
  out.sheet = box('.sheet')
  out.setSide = box('.set-side')
  out.primary = q('.btn-primary') ? getComputedStyle(q('.btn-primary')).height : null
  out.secondary = q('.btn-secondary') ? getComputedStyle(q('.btn-secondary')).height : null
  out.selectedRow = q('.side-row.is-active') ? getComputedStyle(q('.side-row.is-active')).backgroundColor : null
  out.type = {}
  const t = (sel, name) => {
    const el = q(sel)
    if (el) out.type[name] = getComputedStyle(el).fontSize
  }
  t('.toolbar-title', 'title')
  t('.answer p', 'body')
  t('.answer-h3', 'heading')
  t('.side-row', 'row')
  t('.ctx-use', 'stats')
  t('.code-block code', 'code')
  return out
}

function motionAudit() {
  const anim = (sel) => {
    const el = root.querySelector(sel)
    if (!el) return null
    const cs = getComputedStyle(el)
    return { transform: cs.transform, opacity: Number(cs.opacity), animation: cs.animationName, state: cs.animationPlayState }
  }
  return {
    inspector: anim('.inspector'),
    popover: anim('.popover:not(.submenu)'),
    palette: anim('.palette'),
    selection: anim('.selection-pop'),
    process: anim('.process.is-running'),
    send: anim('.send-btn'),
    sheetContent: anim('.sheet-scroll')
  }
}

window.__native = {
  state,
  get ready() {
    return document.body.classList.contains('painted')
  },
  render,
  setTheme(theme) {
    state.theme = theme
    render()
  },
  setAccent(accent) {
    state.accent = accent
    render()
  },
  setScreen(screen) {
    state.screen = screen
    render()
  },
  setPage(page) {
    state.page = page
    state.screen = 'settings'
    render()
  },
  playMotion,
  clearMotion() {
    root.classList.remove(...MOTIONS.map((m) => `m-${m}`), 'is-frozen')
  },
  contrastAudit,
  overflowAudit,
  ellipsisAudit,
  geometryAudit,
  motionAudit
}

/* ── control bar ─────────────────────────────────────────────────────── */

function buildBar() {
  const bar = document.getElementById('controlbar')
  const names = [
    ['empty', '1 空白'],
    ['conversation', '2 主对话'],
    ['branch', '3 分支'],
    ['streaming', '4 生成中'],
    ['menu-preset', '5a 预设'],
    ['menu-context', '5b 右键'],
    ['file', '6 文件'],
    ['pdf', '7 论文'],
    ['notes', '8 笔记'],
    ['settings', '9 设置'],
    ['search', '10 搜索'],
    ['controls', '11 控件']
  ]
  bar.innerHTML = `
    <div class="bar-group bar-screens">${names.map(([id, label]) => `<button data-screen="${id}" class="${id === state.screen ? 'is-on' : ''}">${label}</button>`).join('')}</div>
    <span class="bar-sep"></span>
    <div class="bar-group"><button data-theme="light" class="${state.theme === 'light' ? 'is-on' : ''}">浅色</button><button data-theme="dark" class="${state.theme === 'dark' ? 'is-on' : ''}">深色</button></div>
    <span class="bar-sep"></span>
    <div class="bar-group"><button data-accent="blue" class="${state.accent === 'blue' ? 'is-on' : ''}">蓝</button><button data-accent="purple" class="${state.accent === 'purple' ? 'is-on' : ''}">紫</button></div>
    <span class="bar-sep"></span>
    <div class="bar-group"><select id="bar-page">${Object.keys(PAGES).map((p) => `<option ${p === state.page ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
    <span class="bar-sep"></span>
    <div class="bar-group bar-motions">${MOTIONS.map((m) => `<button data-motion="${m}">${({ branch: '开分支', preset: '预设菜单', 'settings-page': '设置分页', streaming: '生成中', selection: '选区工具条', palette: '命令面板' })[m]}</button>`).join('')}</div>
    <span class="bar-sep"></span>
    <div class="bar-group"><button data-rm="${state.rm ? '0' : '1'}" class="${state.rm ? 'is-on' : ''}">减弱动效</button><button id="bar-hide">隐藏 ⌘\\</button></div>
  `

  bar.querySelectorAll('[data-screen]').forEach((b) =>
    b.addEventListener('click', () => {
      state.screen = b.dataset.screen
      if (b.dataset.screen === 'settings' && !PAGES[state.page]) state.page = '模型预设'
      render()
      bar.querySelectorAll('[data-screen]').forEach((x) => x.classList.toggle('is-on', x.dataset.screen === state.screen))
    })
  )
  bar.querySelectorAll('[data-theme]').forEach((b) =>
    b.addEventListener('click', () => {
      state.theme = b.dataset.theme
      render()
      bar.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('is-on', x.dataset.theme === state.theme))
    })
  )
  bar.querySelectorAll('[data-accent]').forEach((b) =>
    b.addEventListener('click', () => {
      state.accent = b.dataset.accent
      render()
      bar.querySelectorAll('[data-accent]').forEach((x) => x.classList.toggle('is-on', x.dataset.accent === state.accent))
    })
  )
  document.getElementById('bar-page').addEventListener('change', (e) => {
    state.page = e.target.value
    state.screen = 'settings'
    render()
  })
  bar.querySelectorAll('[data-motion]').forEach((b) =>
    b.addEventListener('click', () => {
      playMotion(b.dataset.motion, null)
      window.setTimeout(() => {
        root.classList.remove(...MOTIONS.map((m) => `m-${m}`), 'is-frozen')
      }, 900)
    })
  )
  bar.querySelectorAll('[data-rm]').forEach((b) =>
    b.addEventListener('click', () => {
      state.rm = !state.rm
      b.classList.toggle('is-on', state.rm)
      b.dataset.rm = state.rm ? '0' : '1'
      document.documentElement.classList.toggle('rm', state.rm)
    })
  )
  document.getElementById('bar-hide').addEventListener('click', () => {
    state.bar = false
    document.body.classList.add('no-bar')
  })
  window.addEventListener('keydown', (e) => {
    if (e.metaKey && e.key === '\\') {
      state.bar = !state.bar
      document.body.classList.toggle('no-bar', !state.bar)
    }
  })
}

render()
buildBar()
document.fonts.ready.then(() => {
  positionOverlays()
  document.body.classList.add('painted')
})
