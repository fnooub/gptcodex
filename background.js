// background.js

// =================================================================================
// 1. CẤU HÌNH REMOTE & QUẢN LÝ KEY (THAY THẾ CODE CŨ)
// =================================================================================

const BASE_CONFIG_URL = "https://csdl.nghnampro.workers.dev/srtapp/api/";

// Biến lưu trữ cấu hình Global (Mặc định rỗng để tránh lỗi null)
let APP_CONFIG = {
    ai_config: {
        model: "google/gemini-2.0-flash-001",
        prompts: {
            optimize: "",
            translate: "",
            suggestion: ""
        }
    },
    api_keys: {
        openrouter: [],
        pexels: [],
        pixabay: []
    }
};

let currentKeyIndex = 0;

// --- KHỞI TẠO: ĐỌC TỪ STORAGE KHI MỞ EXTENSION ---
// Mục đích: Nếu người dùng đã nhập pass trước đó, load ngay config mà không cần fetch lại
chrome.storage.local.get(['appConfig'], (result) => {
    if (result.appConfig) {
        APP_CONFIG = result.appConfig;
        console.log("♻️ [System] Đã khôi phục cấu hình từ Local Storage.", APP_CONFIG);
    } else {
        console.log("⚠️ [System] Chưa có cấu hình. Vui lòng nhập mật khẩu (API Key) để kích hoạt.");
    }
});

// --- HÀM LOGIN & FETCH CONFIG ---
async function loginAndFetchConfig(password) {
    const url = `${BASE_CONFIG_URL}${password}`;
    console.log(`📥 [Login] Đang tải cấu hình từ: ${url}`);

    try {
        const response = await fetch(url);
        if (response.ok) {
            const data = await response.json();
            
            // Validate dữ liệu cơ bản
            if (data && data.api_keys) {
                // Cập nhật biến Global
                APP_CONFIG = data;
                
                // Lưu vào Storage để dùng cho lần sau
                await chrome.storage.local.set({ 
                    appConfig: data,
                    userPassword: password 
                });
                
                console.log("✅ [Login] Thành công! Cấu hình đã được lưu.");
                return { success: true };
            } else {
                return { success: false, message: "Dữ liệu trả về không hợp lệ." };
            }
        } else {
            return { success: false, message: `Sai mật khẩu hoặc lỗi Server (${response.status})` };
        }
    } catch (error) {
        console.error("❌ [Login] Lỗi kết nối:", error);
        return { success: false, message: "Không thể kết nối đến Server." };
    }
}

// =================================================================================
// 2. KHAI BÁO BIẾN STATE (GIỮ NGUYÊN LOGIC CŨ)
// =================================================================================

let jsonData = [];
let activeSlot = "cut_1";
let downloadIdToSlotIdMap = {}; // Map để theo dõi lượt tải
let urlToSlotIdMap = {};
let isTakingScreenshot = false; // Cờ đánh dấu đang chụp ảnh
let lastCapturedUrl = "";

// Hàm để lưu trạng thái hiện tại vào storage
function saveDataToStorage() {
  chrome.storage.local.set({ 
    jsonData: jsonData, 
    activeSlot: activeSlot 
  });
  // console.log("💾 [Storage] Đã lưu trạng thái.");
}

// Tải dữ liệu từ storage khi service worker khởi động
chrome.storage.local.get(['jsonData', 'activeSlot'], (result) => {
  if (result.jsonData && result.jsonData.length > 0) {
    jsonData = result.jsonData;
    console.log('📂 [Init] Đã khôi phục jsonData:', jsonData);
  }
  if (result.activeSlot) {
    activeSlot = result.activeSlot;
    console.log('📂 [Init] Đã khôi phục activeSlot:', activeSlot);
  }
});

function createDefaultJson(slotId, videoId = '') {
    return {
        id: slotId,
        videoId: videoId,
        flip: 1,
        select: 1, // Mặc định là 1
        mediaFormat: "video"
    };
}

// =================================================================================
// 3. XỬ LÝ WEB REQUEST (BẮT LINK CANVA)
// =================================================================================

chrome.webRequest.onCompleted.addListener(
  function(details) {
    const url = details.url;

    // Nếu URL này giống hệt URL vừa xử lý xong thì bỏ qua ngay
    if (url === lastCapturedUrl) {
        // console.log("🚫 [Duplicate] Bỏ qua request trùng lặp:", url);
        return;
    }

    const isVideo = url.includes(".mp4?");
    const isImage = url.includes(".jpg?");
    const isInternalImage = url.includes("uri:ifs");


    // Lọc bỏ các URL là thumbnail rác của Canva
    if (url.includes("thumbnail-file")) {
      return; 
    }
    // --------------------------------

    // Bắt ảnh public của Canva
    const isPublicCanvaImage = url.includes("media-public.canva.com") && (url.endsWith("s2.jpg") || url.endsWith("s3.jpg"));

    if (isVideo || isInternalImage || isPublicCanvaImage) {
      // LỌC RESOLUTION CHO VIDEO
      if (isVideo) {
        try {
          const urlObj = new URL(url);
          const resolution = urlObj.searchParams.get('resolution');
          
          if (resolution && parseInt(resolution, 10) <= 500) {
            // console.log(`[Filter] Bỏ qua video resolution thấp: ${resolution}`);
            return; 
          }
        } catch (e) {
          console.error("Lỗi parse URL video:", e);
        }
      }

      lastCapturedUrl = url;
      
      // LOGIC GỐC: Gán media cho slot đang active
      const slotToUpdate = jsonData.find(slot => slot.id === activeSlot);
      if (slotToUpdate) {
        slotToUpdate.videoId = url;
        slotToUpdate.mediaFormat = isVideo ? "video" : "image";
        saveDataToStorage(); 
        console.log(`✅ [Media] Cập nhật ${activeSlot}:`, slotToUpdate.mediaFormat);
        chrome.runtime.sendMessage({ 
          command: 'updateSlot', 
          slotId: activeSlot, 
          data: slotToUpdate 
        });
      }
    }
  },
  { urls: ["*://*.canva.com/*"] }
);

// =================================================================================
// 4. XỬ LÝ DOWNLOAD (ĐỔI TÊN FILE & CHẶN RÁC)
// =================================================================================

// Lắng nghe sự kiện thay đổi trạng thái tải xuống
chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state && delta.state.current === 'complete') {
    const downloadId = delta.id;
    const slotId = downloadIdToSlotIdMap[downloadId];

    if (slotId) {
      console.log(`⬇️ [Download] Hoàn tất cho ${slotId} (ID: ${downloadId})`);
      const slotToUpdate = jsonData.find(slot => slot.id === slotId);
      
      if (slotToUpdate) {
        slotToUpdate.select = 0; // Chuyển select về 0
        saveDataToStorage();
        chrome.runtime.sendMessage({ command: 'updateAllData', data: jsonData });
      }
      
      delete downloadIdToSlotIdMap[downloadId];
    }
  }
});

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
    
    // 1. [LOGIC CHẶN MỚI]
    // Chỉ chặn download rác KHI đang chụp ảnh
    if (downloadItem.url.includes("export-download.canva.com") && 
        !urlToSlotIdMap[downloadItem.url] && 
        isTakingScreenshot) { 
        
        console.log("🚫 [Block] Đã chặn download 'rác' do chụp ảnh sinh ra:", downloadItem.id);
        chrome.downloads.cancel(downloadItem.id);
        return; 
    }

    console.log("=== BẮT ĐẦU XÁC ĐỊNH TÊN TỆP ===");

    // 2. Xác định nguồn gốc của lượt tải
    const isFromExtension = urlToSlotIdMap[downloadItem.url];
    const isFromCanva = downloadItem.url && downloadItem.url.includes('canva.com');
    const isDataUrlForScreenshot = downloadItem.url.startsWith('data:');
    
    if (!isFromExtension && !isFromCanva && !isDataUrlForScreenshot) {
        suggest(); // Giữ tên tệp gốc
        return true;
    }

    // 3. Gán slotId một cách an toàn
    let slotIdForThisDownload;
    if (isFromExtension) {
        slotIdForThisDownload = urlToSlotIdMap[downloadItem.url];
    } else if (isFromCanva || isDataUrlForScreenshot) {
        slotIdForThisDownload = activeSlot;
    }

    if (!slotIdForThisDownload) {
        suggest();
        return true;
    }

    const fileNumber = slotIdForThisDownload.split('_')[1];
    if (!fileNumber) {
        suggest();
        return true;
    }

    let extension = '';
    const urlString = downloadItem.url.toLowerCase();
    const originalFilename = downloadItem.filename.toLowerCase();
    const mimeType = downloadItem.mime.toLowerCase();

    if (urlString.includes('.png') || originalFilename.endsWith('.png')) extension = 'png';
    else if (urlString.includes('.jpg') || urlString.includes('.jpeg') || originalFilename.endsWith('.jpg') || originalFilename.endsWith('.jpeg')) extension = 'jpg';
    else if (urlString.includes('.gif') || originalFilename.endsWith('.gif')) extension = 'gif';
    else if (urlString.includes('.mp4') || originalFilename.endsWith('.mp4')) extension = 'mp4';
    else if (urlString.includes('.webm') || originalFilename.endsWith('.webm')) extension = 'webm';

    if (!extension && (mimeType.startsWith('image/') || mimeType.startsWith('video/'))) {
        extension = mimeType.split('/')[1] || '';
    }
    
    if (!extension) {
        suggest();
        return true;
    }

    // Fix lỗi jpg
    extension = extension.split('+')[0].replace('jpeg', 'jpg');

    const newFilename = `cut_${fileNumber}.${extension}`;
    
    downloadIdToSlotIdMap[downloadItem.id] = slotIdForThisDownload;
    
    console.log(`📝 Đổi tên thành: ${newFilename} (Slot: ${slotIdForThisDownload})`);

    suggest({
        filename: newFilename,
        conflictAction: 'overwrite'
    });
    
    return true;
});


// =================================================================================
// 5. AI LOGIC (CẬP NHẬT DÙNG DYNAMIC CONFIG)
// =================================================================================

// Prompt tối ưu text (dùng template từ server)
function createPromptWithContext(index, dataArray) {
    const targetText = dataArray[index].originalText;
    
    // Lấy template từ config đã lưu
    let template = APP_CONFIG.ai_config.prompts.optimize;
    
    // Fallback nếu config chưa load kịp
    if (!template) {
        template = "Bạn là một công cụ chuyên nghiệp. Phân tích văn bản và rút ra từ khóa hình ảnh tiếng Việt.\nVĂN BẢN GỐC: \"{text}\"\nOUTPUT:";
    }

    return template.replace("{text}", targetText);
}

/**
 * Hàm gọi AI (Dùng Key từ APP_CONFIG)
 */
async function callGeminiWithRotation(instruction) {
    // Kiểm tra API Key
    if (!APP_CONFIG.api_keys.openrouter || APP_CONFIG.api_keys.openrouter.length === 0) {
        throw new Error("⚠️ Chưa có API Key. Vui lòng vào Tab Setting nhập mật khẩu.");
    }

    const keys = APP_CONFIG.api_keys.openrouter;
    const endpoint = `https://router.nghnampro.workers.dev`; // Router Proxy
    const model = APP_CONFIG.ai_config.model || "google/gemini-2.0-flash-001";

    // Thử xoay vòng key
    for (let i = 0; i < keys.length; i++) {
        if (currentKeyIndex >= keys.length) currentKeyIndex = 0;
        
        const apiKey = keys[currentKeyIndex];
        
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: model,
                    messages: [{ role: "user", content: instruction }]
                })
            });

            if (response.ok) {
                const data = await response.json();
                if (data.choices && data.choices[0]?.message?.content) {
                    return data.choices[0].message.content.trim().replace(/^"|"$/g, '');
                }
            } else {
                console.warn(`⚠️ Key ...${apiKey.slice(-4)} lỗi ${response.status}. Thử key khác.`);
            }
        } catch (error) {
            console.warn(`❌ Lỗi mạng key ...${apiKey.slice(-4)}:`, error);
        }
        
        // Chuyển sang key tiếp theo
        currentKeyIndex = (currentKeyIndex + 1) % keys.length;
    }
    throw new Error('Tất cả API key OpenRouter đều lỗi hoặc hết hạn.');
}

// =================================================================================
// 6. XỬ LÝ MESSAGE (MAIN LOGIC)
// =================================================================================

// Hàm này bao gồm cơ chế query tab và kiểm tra lỗi kết nối
function sendMessageToActiveTab(payload) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs && tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, payload, (response) => {
                // Kiểm tra lỗi kết nối (ví dụ chưa F5 trang)
                if (chrome.runtime.lastError) {
                    console.warn("⚠️ Lỗi kết nối Content Script:", chrome.runtime.lastError.message);
                    // Báo cho Panel hiện thẻ <div id="connection-warning">
                    chrome.runtime.sendMessage({ command: 'show-connection-error' });
                }
            });
        } else {
            // Không tìm thấy tab active nào
            chrome.runtime.sendMessage({ command: 'show-connection-error' });
        }
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message.command) {
      
      // --- [MỚI] LOGIN ---
      case 'login':
        if (message.password) {
            const result = await loginAndFetchConfig(message.password);
            sendResponse(result);
        } else {
            sendResponse({ success: false, message: "Mật khẩu trống" });
        }
        break;

      case 'setActiveSlot':
        activeSlot = message.slotId;
        lastCapturedUrl = "";
        console.log(`👉 Chuyển kênh active sang: ${activeSlot}`);
        saveDataToStorage();
        break;

      case 'getAllData':
        // Gửi kèm trạng thái login để Panel biết đường hiển thị
        const isLoggedIn = (APP_CONFIG.api_keys.openrouter.length > 0);
        sendResponse({ data: jsonData, activeSlot: activeSlot, isLoggedIn: isLoggedIn });
        break;
        
      case 'updateJsonData':
        const { slotId, videoId } = message;
        const slotToUpdate = jsonData.find(slot => slot.id === slotId);
        if (slotToUpdate) {
          slotToUpdate.videoId = videoId;
          if (videoId === "") {
              slotToUpdate.select = 1;
              console.log(`🧹 [Clear] Đã xóa media và đặt lại select: 1 cho ${slotId}`);
          }
          if (videoId.includes(".mp4")) {
              slotToUpdate.mediaFormat = "video";
          } else {
              slotToUpdate.mediaFormat = "image";
          }
          saveDataToStorage();
          chrome.runtime.sendMessage({ command: 'updateSlot', slotId: slotId, data: slotToUpdate });
        }
        break;

      case 'initializeData':
        jsonData = message.data;
        activeSlot = "cut_1";
        console.log('📦 JSON data đã được khởi tạo.');
        saveDataToStorage();
        break;

      case 'toggleFlip':
        const slotToFlip = jsonData.find(slot => slot.id === message.slotId);
        if (slotToFlip) {
          slotToFlip.flip = slotToFlip.flip === 0 ? 1 : 0; 
          saveDataToStorage();
          chrome.runtime.sendMessage({ command: 'updateAllData', data: jsonData });
        }
        break;

      case 'optimizeText':
        const slotToOptimize = jsonData.find(slot => slot.id === message.slotId);
        const slotIndex = jsonData.findIndex(slot => slot.id === message.slotId);
        if (slotToOptimize && slotIndex !== -1) {
          try {
            const prompt = createPromptWithContext(slotIndex, jsonData);
            const optimizedText = await callGeminiWithRotation(prompt);
            slotToOptimize.optimizedText = optimizedText;
            saveDataToStorage();
            console.log(`✨ Đã tối ưu text cho ${message.slotId}:`, optimizedText);
            chrome.runtime.sendMessage({ 
              command: 'updateOptimizedText', 
              slotId: message.slotId,
              newText: optimizedText,
              fullData: jsonData
            });
          } catch (error) {
            console.error(`Lỗi khi tối ưu text cho ${message.slotId}:`, error);
            chrome.runtime.sendMessage({
                command: 'optimizationError',
                slotId: message.slotId,
                error: error.message
            });
          }
        }
        break;

      case 'downloadVideo':
        if (message.url && message.slotId) {
          urlToSlotIdMap[message.url] = message.slotId;
          console.log(`📥 Đăng ký tải file cho slot: ${message.slotId}`);
          chrome.downloads.download({ url: message.url }, (downloadId) => {
            if (!downloadId) {
              console.error("Lỗi khi bắt đầu tải xuống:", chrome.runtime.lastError?.message);
            }
            // Xóa map sau 10s để tránh rác bộ nhớ
            setTimeout(() => {
              delete urlToSlotIdMap[message.url];
            }, 10000);
          });
        }
        break;

      case 'clickDeleteButton':
        // Dùng hàm chung: Rất gọn, đã bao gồm query tab và bắt lỗi F5
        sendMessageToActiveTab({ command: 'clickDeleteButton' });
        break;

      case 'executeCanvaSearch':
        // Dùng hàm chung: Truyền thêm query từ message vào payload
        sendMessageToActiveTab({ 
            command: 'executeCanvaSearch', 
            query: message.query 
        });
        break;

      case 'captureScreenshot':
        // [QUAN TRỌNG] Vẫn giữ nguyên logic flag đặc thù ở đây
        isTakingScreenshot = true;
        console.log("📸 Đã bật chế độ chụp ảnh (Chặn download rác trong 5s)...");
        
        setTimeout(() => {
            isTakingScreenshot = false;
            console.log("📸 Đã tắt chế độ chụp ảnh.");
        }, 5000);

        // Sau khi xử lý xong logic riêng, gọi hàm chung để gửi lệnh đi
        sendMessageToActiveTab({ command: 'captureScreenshot' });
        break;

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs && tabs.length > 0) {
            chrome.tabs.sendMessage(tabs[0].id, { command: 'captureScreenshot' });
          }
        });
        break;

      case 'screenshotCaptured':
        const { dataUrl } = message;
        const slotToUpdateForScreenshot = jsonData.find(slot => slot.id === activeSlot);
        if (slotToUpdateForScreenshot) {
          slotToUpdateForScreenshot.videoId = dataUrl;
          slotToUpdateForScreenshot.mediaFormat = 'image';
          saveDataToStorage();
          console.log(`📸 Đã lưu ảnh chụp cho ${activeSlot}`);
          chrome.runtime.sendMessage({ 
            command: 'updateSlot', 
            slotId: activeSlot, 
            data: slotToUpdateForScreenshot
          });
        }
        break;

      case 'translateText':
        if (message.text) {
          try {
            // Lấy template dịch từ Config
            let instruction = APP_CONFIG.ai_config.prompts.translate;
            if (!instruction) {
                // Fallback nếu chưa có config
                instruction = "Dịch cụm từ sau sang tiếng Anh tìm kiếm hình ảnh. Chỉ trả về kết quả.\nVĂN BẢN GỐC: \"{text}\"\nOUTPUT:";
            }
            // Replace placeholder
            instruction = instruction.replace("{text}", message.text);

            const translatedText = await callGeminiWithRotation(instruction);
            console.log(`🔤 Dịch "${message.text}" -> "${translatedText}"`);
            sendResponse({ status: 'success', translatedText: translatedText });
          } catch (error) {
            console.error('Lỗi khi dịch:', error);
            sendResponse({ status: 'error', message: error.message });
          }
        } else {
          sendResponse({ status: 'error', message: 'Không có văn bản để dịch.' });
        }
        break;
    }
  })();
  return true; // Giữ kết nối async cho sendResponse
});

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});