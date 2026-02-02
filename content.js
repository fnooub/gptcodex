// content.js
console.log("Canva Content Script đã được tiêm!");

// Selector
const CANVA_SEARCH_TEXTAREA_SELECTOR = 'textarea[placeholder="Tìm kiếm thành phần"]';
const OLD_CANVA_SEARCH_SELECTOR = '.CAi1bQ'; // Selector dự phòng
const DESIGN_AREA_SELECTOR = 'div._14BoqA'; // Selector khu vực thiết kế

// =======================================================
// [THÊM MỚI] LOGIC CỦA SPEECHRECOGNITION
// =======================================================
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;

if (SpeechRecognition) {
    recognition = new SpeechRecognition();
    recognition.lang = "vi-VN";
    recognition.continuous = false;
    recognition.interimResults = false;

    // Khi có kết quả
    recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        
        // [CHỈNH SỬA]
        // Không tìm kiếm tại đây. Chỉ gửi kết quả về cho panel.js
        chrome.runtime.sendMessage({ command: "speech-ended", text: transcript });
    };

    // Xử lý lỗi
    recognition.onerror = (event) => {
        console.error("Lỗi SpeechRecognition:", event.error);
        chrome.runtime.sendMessage({ command: "speech-error", error: event.error });
    };

} else {
    console.error("Canva Speech: Trình duyệt không hỗ trợ Web Speech API.");
}
// =======================================================
// [KẾT THÚC THÊM MỚI]
// =======================================================


// Hàm chụp ảnh khu vực thiết kế (Giữ nguyên)
function captureDesignArea() {
  const designArea = document.querySelector(DESIGN_AREA_SELECTOR); 
  if (!designArea) {
    alert('Không tìm thấy khu vực thiết kế của Canva để chụp!');
    console.error(`Không tìm thấy phần tử '${DESIGN_AREA_SELECTOR}'`);
    return;
  }
  console.log("Đã tìm thấy khu vực thiết kế, bắt đầu chụp...");
  html2canvas(designArea, { scale: 2, useCORS: true, backgroundColor: null })
    .then(canvas => {
      const dataUrl = canvas.toDataURL('image/png');
      console.log("Chụp ảnh thành công, đang gửi dữ liệu về background...");
      chrome.runtime.sendMessage({ 
        command: 'screenshotCaptured', 
        dataUrl: dataUrl 
      });
    }).catch(error => {
      console.error('Lỗi khi dùng html2canvas:', error);
      alert('Có lỗi xảy ra trong quá trình chụp ảnh.');
    });
}

// [GIỮ LẠI] HÀM 1: Xóa text trong ô search
function clearSearchBar() {
    console.log("Đang xóa nội dung ô tìm kiếm...");
    const targetElement = document.querySelector(CANVA_SEARCH_TEXTAREA_SELECTOR) || document.querySelector(OLD_CANVA_SEARCH_SELECTOR);

    if (targetElement) {
        targetElement.focus();
        // Giả lập Ctrl+A
        const ctrlAEvent = new KeyboardEvent("keydown", {
            key: "a", code: "KeyA", ctrlKey: true, bubbles: true
        });
        targetElement.dispatchEvent(ctrlAEvent);
        // Giả lập Delete
        const deleteEvent = new KeyboardEvent("keydown", {
            key: "Delete", code: "Delete", bubbles: true
        });
        targetElement.dispatchEvent(deleteEvent);
        
        // Đảm bảo React nhận giá trị rỗng
        targetElement.value = "";
        const inputEvent = new Event('input', { bubbles: true });
        targetElement.dispatchEvent(inputEvent);
    } else {
        console.error("Không tìm thấy ô search để xóa.");
    }
}

// [GIỮ LẠI] HÀM 2: Xóa media trên canvas
function deleteCanvasMedia() {
    console.log("Nhận được lệnh xóa media trên canvas.");
    const designArea = document.querySelector(DESIGN_AREA_SELECTOR) || document.body; 
    
    designArea.focus(); // Focus vào khu vực thiết kế

    // Giả lập phím Delete
    const deleteEvent = new KeyboardEvent("keydown", {
        key: "Delete", code: "Delete", bubbles: true, keyCode: 46
    });
    designArea.dispatchEvent(deleteEvent);

    // Giả lập phím Backspace (dự phòng)
    const backspaceEvent = new KeyboardEvent("keydown", {
        key: "Backspace", code: "Backspace", bubbles: true, keyCode: 8
    });
    designArea.dispatchEvent(backspaceEvent);
    console.log("Đã gửi phím Delete/Backspace.");
}

// [GIỮ LẠI] HÀM THỰC THI TÌM KIẾM
function executeSearchOnCanva(searchText) {
    
    // Bước 1: Xóa ô search trước
    clearSearchBar(); 
        
    let targetTextarea = document.querySelector(CANVA_SEARCH_TEXTAREA_SELECTOR) || document.querySelector(OLD_CANVA_SEARCH_SELECTOR);

    if (targetTextarea) {
        console.log(`Đang tìm kiếm: ${searchText}`);
        
        targetTextarea.value = searchText;
        
        // Giả lập sự kiện 'input' và 'change' để Canva (React) nhận giá trị
        const inputEvent = new Event('input', { bubbles: true });
        targetTextarea.dispatchEvent(inputEvent);
        const changeEvent = new Event('change', { bubbles: true });
        targetTextarea.dispatchEvent(changeEvent);
        
        targetTextarea.focus();

        // Giả lập nhấn phím Enter để thực thi tìm kiếm
        const enterEvent = new KeyboardEvent('keydown', {
            key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
            bubbles: true, cancelable: true
        });
        targetTextarea.dispatchEvent(enterEvent);
        
    } else {
        console.error("Canva Content Script: Không tìm thấy cả hai ô tìm kiếm.");
    }
}


// =======================================================
// [CHỈNH SỬA] LẮNG NGHE LỆNH (GỘP CÁC LỆNH VÀO 1 CHỖ)
// =======================================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  
  // Lệnh này giờ sẽ xóa media
  if (message.command === 'clickDeleteButton') {
    console.log("Nhận được lệnh xóa media (clickDeleteButton).");
    deleteCanvasMedia();
    sendResponse({ status: "media_deleted" });
  }
  
  // Lệnh này giờ tìm kiếm (đã bao gồm xóa search)
  if (message.command === 'executeCanvaSearch') {
    console.log("Nhận được lệnh tìm kiếm:", message.query);
    executeSearchOnCanva(message.query);
    sendResponse({ status: "search_executed" });
  }
  
  // Xử lý lệnh yêu cầu chụp ảnh (Giữ nguyên)
  if (message.command === 'captureScreenshot') {
    captureDesignArea();
    sendResponse({ status: "capture_started" });
  }

  // --- [THÊM MỚI] Lệnh xử lý voice ---
  if (!recognition && (message.command === 'start-speech' || message.command === 'stop-speech')) {
        sendResponse({ status: "error", error: "API không khả dụng." });
        return true;
  }
  
  if (message.command === 'start-speech') {
        try {
            recognition.start();
            sendResponse({ status: "listening" });
        } catch (e) {
            console.warn("SpeechRecognition lỗi khi start (có thể đã chạy):", e.message);
            // Gửi lỗi về để panel.js xử lý
            chrome.runtime.sendMessage({ command: "speech-error", error: e.message });
            sendResponse({ status: "error" });
        }
  }
    
  if (message.command === 'stop-speech') {
        recognition.stop();
        sendResponse({ status: "stopping" });
  }
  // --- [KẾT THÚC THÊM MỚI] ---

  return true; // Giữ kết nối mở
});