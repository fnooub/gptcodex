document.addEventListener('DOMContentLoaded', () => {
    // --- KHAI BÁO BIẾN ---
    const textInput = document.getElementById('text-input');
    const textInputSecondary = document.getElementById('text-input-secondary');
    const createSlotsBtn = document.getElementById('create-slots-btn');
    const slotsContainer = document.getElementById('dynamic-slots-container');
    const jsonOutput = document.getElementById('json-output');
    const downloadAllBtn = document.getElementById('download-all-btn');
    const downloadJsonBtn = document.getElementById('download-json-btn');
    let parsedSrtCache = [];
    const downloadedSlots = new Set();

    // --- [THÊM MỚI] XỬ LÝ UPLOAD FILE SRT ---
    const srtFileInput = document.getElementById('srt-file-input');

    if (srtFileInput) {
        srtFileInput.addEventListener('change', (event) => {
            const file = event.target.files[0];
            if (!file) return;

            // Kiểm tra đuôi file (tùy chọn)
            if (!file.name.endsWith('.srt')) {
                alert("Vui lòng chọn file .srt");
                return;
            }

            const reader = new FileReader();
            
            // Khi đọc file xong
            reader.onload = (e) => {
                const content = e.target.result;
                
                // 1. Điền nội dung vào ô Textarea cũ
                textInput.value = content;

                // 2. Lưu ngay vào Storage (để reload không mất)
                chrome.storage.local.set({ srtText: content });

                // 3. Thông báo nhỏ (hoặc log)
                console.log(`Đã tải nội dung từ file: ${file.name}`);
                
                // (Tùy chọn) Tự động kích hoạt nút tạo slot luôn nếu muốn
                // createSlotsBtn.click(); 
            };

            // Bắt đầu đọc file dưới dạng text
            reader.readAsText(file);
        });
    }
    // --- [KẾT THÚC THÊM MỚI] ---

    // ==========================================================
    // [THÊM MỚI] LOGIC ĐIỀU KHIỂN VOICE
    // ==========================================================
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let isRecognizing = false; // Trạng thái đang nghe
    let voiceSearchSlotId = null; // Lưu ID của slot kích hoạt voice

    // Biến lưu trữ kết quả dịch gần nhất
    let translationCache = {
        original: "",   // Từ khóa gốc tiếng Việt
        translated: ""  // Từ khóa đã dịch tiếng Anh
    };

    // --- [MỚI] BIẾN CHO LOGIN ---
    const loginBtn = document.getElementById('login-btn');
    const passwordInput = document.getElementById('api-password');
    const loginStatus = document.getElementById('login-status');

    // 1. Kiểm tra trạng thái khi mở Panel
    chrome.storage.local.get(['userPassword', 'appConfig'], (result) => {
        if (result.userPassword && result.appConfig) {
            passwordInput.value = result.userPassword; // Tự điền pass cũ
            loginStatus.textContent = "✅ Đã lưu cấu hình. Sẵn sàng sử dụng.";
            loginStatus.style.color = "green";
        }
    });

    // 2. Sự kiện nhấn nút Đăng nhập
    if (loginBtn) {
        loginBtn.addEventListener('click', () => {
            const password = passwordInput.value.trim();
            
            if (!password) {
                alert("Vui lòng nhập mật khẩu!");
                return;
            }

            loginStatus.textContent = "⏳ Đang kết nối server...";
            loginStatus.style.color = "orange";
            loginBtn.disabled = true;

            // Gửi lệnh sang Background
            chrome.runtime.sendMessage({ command: 'login', password: password }, (response) => {
                loginBtn.disabled = false;
                
                if (response && response.success) {
                    loginStatus.textContent = "✅ Đăng nhập thành công! Cấu hình mới đã được tải.";
                    loginStatus.style.color = "green";
                    
                    // (Tùy chọn) Xóa ô input để bảo mật hoặc giữ nguyên
                    // passwordInput.value = ""; 
                } else {
                    loginStatus.textContent = `❌ Lỗi: ${response ? response.message : "Unknown error"}`;
                    loginStatus.style.color = "red";
                }
            });
        });
    }

    // Hàm gửi tin nhắn đến content.js
    function sendMessageToContentScript(message) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0] && tabs[0].id) {
                chrome.tabs.sendMessage(tabs[0].id, message, (response) => {
                    if (chrome.runtime.lastError) {
                        console.error(chrome.runtime.lastError.message);
                        resetVoiceUI("Lỗi: Không kết nối được. Hãy làm mới tab Canva.");
                    } else if (response && response.status === "error") {
                        resetVoiceUI(`Lỗi: ${response.error || 'Không xác định'}`);
                    }
                });
            } else {
                 resetVoiceUI("Không tìm thấy tab Canva active.");
            }
        });
    }

    // Hàm reset UI của nút voice
    function resetVoiceUI(errorText = null) {
        isRecognizing = false;
        if (voiceSearchSlotId) {
            const slotElement = slotsContainer.querySelector(`[data-slot-id="${voiceSearchSlotId}"]`);
            if (slotElement) {
                const voiceBtn = slotElement.querySelector('.voice-search-btn');
                if (voiceBtn) {
                    voiceBtn.textContent = errorText || 'Tìm Voice';
                    voiceBtn.disabled = false;
                    voiceBtn.style.backgroundColor = errorText ? '#dc3545' : '#28a745';
                }
            }
        }
        // voiceSearchSlotId = null; // Giữ lại ID để biết nút nào vừa lỗi
    }
    // ==========================================================
    // [KẾT THÚC THÊM MỚI]
    // ==========================================================

    // --- HÀM MỚI: Chuyển đổi số giây thành định dạng SRT (HH:MM:SS,mmm) ---
    function formatSecondsToSrtTime(seconds) {
        const date = new Date(0);
        date.setMilliseconds(seconds * 1000);
        const isoString = date.toISOString();
        // Lấy phần HH:MM:SS.mmm từ ISO string
        let timePart = isoString.substr(11, 12); 
        // Thay dấu chấm (.) thành dấu phẩy (,) cho đúng chuẩn SRT
        return timePart.replace('.', ',');
    }

    // Tự động lưu nội dung SRT khi người dùng gõ
    textInput.addEventListener('input', () => {
        chrome.storage.local.set({ srtText: textInput.value });
    });

    // Tải nội dung SRT đã lưu khi mở panel
    chrome.storage.local.get('srtText', (result) => {
        if (result.srtText) {
            textInput.value = result.srtText;
        }
    });

    // --- HÀM XỬ LÝ SRT ---
    function parseSrtToSlots(srtText) {
        // ... (Giữ nguyên) ...
        const slots = [];
        const blocks = srtText.trim().split(/\n\s*\n/);
        for (const block of blocks) {
            const lines = block.trim().split('\n');
            if (lines.length >= 3) {
                const timeLine = lines[1];
                const text = lines.slice(2).join(' ');
                const timeMatch = timeLine.match(/^(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})$/);
                if (timeMatch) {
                    slots.push({
                        text: text,
                        start: timeMatch[1],
                        end: timeMatch[2]
                    });
                }
            }
        }
        return slots;
    }

    // Hàm chuyển đổi định dạng thời gian SRT sang giây
    function convertSrtTimeToSeconds(timeString) {
        // ... (Giữ nguyên) ...
        const parts = timeString.split(':');
        const secondsParts = parts[2].split(',');
        const hours = parseInt(parts[0], 10);
        const minutes = parseInt(parts[1], 10);
        const seconds = parseInt(secondsParts[0], 10);
        const milliseconds = parseInt(secondsParts[1], 10);
        return (hours * 3600) + (minutes * 60) + seconds + (milliseconds / 1000);
    }

    // --- HÀM GỘP SRT (Logic được port từ Python/JS gốc) ---
    function mergeSrtBlocks(rawSrt) {
        // 1. Parse SRT thô thành mảng object
        const blocks = rawSrt.trim().replace(/\r\n/g, '\n').split(/\n\s*\n/);
        const subs = [];

        for (let block of blocks) {
            const lines = block.trim().split('\n');
            if (lines.length >= 3) {
                const timeLine = lines[1]; 
                const text = lines.slice(2).join(' '); // Nối text lại nếu bị xuống dòng
                const timeMatch = timeLine.match(/^(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})$/);
                
                if (timeMatch) {
                    subs.push({
                        start: timeMatch[1],
                        end: timeMatch[2],
                        // Sử dụng hàm convertSrtTimeToSeconds đã có sẵn trong panel.js của bạn
                        startSec: convertSrtTimeToSeconds(timeMatch[1]), 
                        endSec: convertSrtTimeToSeconds(timeMatch[2]),     
                        text: text.trim()
                    });
                }
            }
        }

        // 2. Logic Gộp (Greedy Merge) - Nếu tổng thời gian < 9s thì gộp tiếp
        const resultGroups = [];
        let currentGroup = [];

        for (const sub of subs) {
            if (currentGroup.length === 0) {
                currentGroup.push(sub);
            } else {
                const startTime = currentGroup[0].startSec;
                const endTime = sub.endSec;
                const potentialDuration = endTime - startTime;

                if (potentialDuration <= 9) {
                    currentGroup.push(sub);
                } else {
                    resultGroups.push(currentGroup);
                    currentGroup = [sub];
                }
            }
        }
        if (currentGroup.length > 0) resultGroups.push(currentGroup);

        // 3. Re-build thành chuỗi SRT mới
        return resultGroups.map((group, i) => {
            const start = group[0].start;
            const end = group[group.length - 1].end;
            const text = group.map(g => g.text).join(' ');
            return `${i + 1}\n${start} --> ${end}\n${text}`;
        }).join('\n\n');
    }

    // --- HÀM TÌM KIẾM VECTEEZY (Giữ nguyên) ---
    async function fetchVecteezy(keyword, type) {
        // ... (Giữ nguyên) ...
        const CONFIG = {
            video: { path: 'free-videos', schemaType: 'VideoObject', extraParams: 'aspect_ratio-ratio16_9=true&duration=5_120' },
            vector: { path: 'free-vector', schemaType: 'ImageObject', extraParams: '' },
            photo: { path: 'free-photos', schemaType: 'ImageObject', extraParams: '' }
        };
        const typeConfig = CONFIG[type];
        if (!typeConfig) { console.error(`Loại không hợp lệ: ${type}.`); return []; }
        const filteredQuery = keyword.replace(/[^a-zA-Z0-9\s]/g, "");
        const encodedKeyword = encodeURIComponent(filteredQuery);
        let url = `https://www.vecteezy.com/${typeConfig.path}/${encodedKeyword}?license-free=true`;
        if (typeConfig.extraParams) { url += `&${typeConfig.extraParams}`; }
        try {
            const response = await fetch(url);
            if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
            const html = await response.text();
            const parser = new DOMParser();
            const doc = parser.parseFromString(html, "text/html");
            const items = doc.querySelectorAll('li.ez-resource-grid__item');
            const results = [];
            items.forEach(item => {
                const isFree = item.dataset.pro === 'false';
                const schemaScript = item.querySelector('script[type="application/ld+json"]');
                if (isFree && schemaScript) {
                    try {
                        const schemaData = JSON.parse(schemaScript.textContent);
                        if (schemaData['@type'] === typeConfig.schemaType) {
                            const baseResult = { title: schemaData.name, pageUrl: schemaData.acquireLicensePage };
                            if (type === 'video') {
                                results.push({ ...baseResult, videoUrl: schemaData.contentUrl, thumbnailUrl: schemaData.thumbnailUrl });
                            } else { 
                                results.push({ ...baseResult, thumbnailUrl: schemaData.contentUrl || schemaData.thumbnailUrl });
                            }
                        }
                    } catch (e) { console.error("Lỗi khi phân tích JSON từ Vecteezy:", e, item); }
                }
            });
            return results;
        } catch (error) { console.error(`Lỗi khi fetch ${type} từ Vecteezy:`, error); return []; }
    }


    // --- HÀM TỐI ƯU HÀNG LOẠT (Giữ nguyên) ---
    function startBatchOptimization(jsonData) {
        // ... (Giữ nguyên) ...
        console.log("🚀 Bắt đầu quá trình tối ưu hàng loạt cho", jsonData.length, "kênh.");
        jsonData.forEach(slotData => {
            const slotElement = slotsContainer.querySelector(`[data-slot-id="${slotData.id}"]`);
            if (slotElement) {
                const optimizeBtn = slotElement.querySelector('.optimize-btn');
                if (optimizeBtn) {
                    optimizeBtn.textContent = 'Đang tối ưu...';
                    optimizeBtn.disabled = true;
                    optimizeBtn.style.backgroundColor = '#6c757d';
                }
            }
            chrome.runtime.sendMessage({
                command: 'optimizeText',
                slotId: slotData.id
            });
        });
    }

    // --- CÁC HÀM XỬ LÝ GIAO DIỆN (Giữ nguyên) ---
    function updateJsonDisplay(data) {
        // ... (Giữ nguyên) ...
        const displayData = data.map(slot => {
            const { originalText, ...rest } = slot;
            if (rest.videoId && rest.videoId.startsWith('data:image/')) {
                return { ...rest, videoId: "[Dữ liệu ảnh Base64...]" };
            }
            return rest;
        });
        jsonOutput.textContent = JSON.stringify(displayData, null, 2);
    }

    function displayVecteezyResults(results, container, mediaType) {
        // ... (Giữ nguyên) ...
        container.innerHTML = '';
        if (results.length === 0) {
            container.innerHTML = '<p style="grid-column: 1 / -1; text-align: center; color: #555;">Không tìm thấy kết quả.</p>';
            return;
        }
        results.forEach(item => {
            const resultItem = document.createElement('img');
            resultItem.src = item.thumbnailUrl;
            resultItem.className = 'vecteezy-result-item';
            resultItem.style.cssText = 'width: 100%; aspect-ratio: 16 / 9; object-fit: cover; cursor: pointer; border: 2px solid transparent; border-radius: 4px;';
            resultItem.title = `Nhấn để chọn: ${item.title}`;
            if (mediaType === 'video') {
                resultItem.dataset.mediaUrl = item.videoUrl;
                resultItem.dataset.mediaType = 'video';
            } else {
                resultItem.dataset.mediaUrl = item.thumbnailUrl.replace('small_2x', 'large_2x');
                resultItem.dataset.mediaType = 'image';
            }
            resultItem.onmouseover = () => { resultItem.style.border = '2px solid #007bff'; };
            resultItem.onmouseout = () => { resultItem.style.border = '2px solid transparent'; };
            container.appendChild(resultItem);
        });
    }

    // --- HÀM TÌM KIẾM VECTEEZY (CÓ CACHE & DYNAMIC INPUT) ---
    async function handleVecteezySearch(mediaType, clickedButton) {
        // 1. Tìm ô input nằm cùng trong Container với nút bấm
        const searchContainer = clickedButton.closest('.vecteezy-container');
        const searchInput = searchContainer.querySelector('.vecteezy-search-input'); 
        const resultsContainer = searchContainer.querySelector('.vecteezy-results');
        const originalText = searchInput.value.trim();

        if (!originalText) {
            alert("Vui lòng nhập từ khóa tìm kiếm!");
            return;
        }

        let keywordToSearch = originalText;
        const originalButtonText = clickedButton.textContent;

        // 2. KIỂM TRA CACHE
        if (translationCache.original === originalText && translationCache.translated) {
            console.log("⚡ Dùng cache đã dịch:", translationCache.translated);
            keywordToSearch = translationCache.translated;
        } 
        else {
            // 3. Nếu chưa có Cache -> Gọi dịch
            clickedButton.textContent = 'Đang dịch...';
            clickedButton.disabled = true;
            
            try {
                const response = await chrome.runtime.sendMessage({
                    command: 'translateText',
                    text: originalText
                });

                if (response && response.status === 'success') {
                    keywordToSearch = response.translatedText;
                    
                    // CẬP NHẬT CACHE
                    translationCache.original = originalText;
                    translationCache.translated = keywordToSearch;
                } else {
                    console.error("Lỗi dịch:", response);
                    alert("Lỗi dịch thuật. Sẽ tìm bằng từ khóa gốc.");
                }
            } catch (err) {
                console.error("Lỗi kết nối:", err);
            } finally {
                clickedButton.disabled = false;
            }
        }

        // 4. Thực hiện tìm kiếm và hiển thị kết quả
        clickedButton.textContent = 'Đang tìm...';
        resultsContainer.innerHTML = `<p style="grid-column: 1 / -1; text-align: center; color: #555;">Đang tìm "${keywordToSearch}"...</p>`;
        
        try {
            const results = await fetchVecteezy(keywordToSearch, mediaType);
            displayVecteezyResults(results, resultsContainer, mediaType);
        } catch (e) {
            resultsContainer.innerHTML = '<p style="grid-column: 1 / -1; text-align: center; color: red;">Lỗi khi tải dữ liệu.</p>';
        } finally {
            clickedButton.textContent = originalButtonText;
        }
    }

    // ==========================================================
    // [CHỈNH SỬA] CẬP NHẬT `createSlotElement` ĐỂ THÊM NÚT VOICE
    // ==========================================================
    function createSlotElement(slotId, text, secondaryText) {
        // ... (Phần lớn giữ nguyên) ...
        const slotDiv = document.createElement('div');
        slotDiv.className = 'slot';
        slotDiv.dataset.slotId = slotId;
        const originalTextP = document.createElement('p');
        originalTextP.className = 'slot-text original-text-display';
        originalTextP.innerHTML = text.trim();
        if (secondaryText && secondaryText.trim() !== '') {
            const secondarySpan = document.createElement('span');
            secondarySpan.className = 'secondary-text-display';
            secondarySpan.textContent = secondaryText.trim();
            originalTextP.appendChild(secondarySpan);
        }
        const optimizedTextDiv = document.createElement('div');
        optimizedTextDiv.className = 'optimized-text-display';
        optimizedTextDiv.style.cssText = 'display: none; margin-top: 8px; padding: 8px; background-color: #e6ffec; border: 1px solid #b8f5c8; border-radius: 4px; cursor: pointer;';
        optimizedTextDiv.title = 'Click để sao chép';
        
        const buttonContainer = document.createElement('div');
        buttonContainer.style.cssText = 'display: flex; gap: 5px; margin-bottom: 10px; margin-top: 10px;';
        
        const optimizeBtn = document.createElement('button');
        optimizeBtn.textContent = 'Tối ưu';
        optimizeBtn.className = 'optimize-btn';
        optimizeBtn.style.cssText = 'flex: 1; padding: 8px; background-color: #17a2b8; color: white; border: none; cursor: pointer; border-radius: 4px;';
        
        const screenshotBtn = document.createElement('button');
        screenshotBtn.textContent = 'Chụp Ảnh';
        screenshotBtn.className = 'screenshot-btn';
        screenshotBtn.style.cssText = 'flex: 1; padding: 8px; background-color: #ffc107; color: #212529; border: none; cursor: pointer; border-radius: 4px;';
        
        const flipBtn = document.createElement('button');
        flipBtn.textContent = 'Flip: TẮT';
        flipBtn.className = 'flip-btn';
        flipBtn.style.cssText = 'flex: 1; padding: 8px; background-color: #6c757d; color: white; border: none; cursor: pointer; border-radius: 4px;';
        
        // --- NÚT VOICE MỚI ---
        const voiceSearchBtn = document.createElement('button');
        voiceSearchBtn.textContent = 'Tìm Voice';
        voiceSearchBtn.className = 'voice-search-btn';
        voiceSearchBtn.style.cssText = 'flex: 1; padding: 8px; background-color: #28a745; color: white; border: none; cursor: pointer; border-radius: 4px;';
        if (!SpeechRecognition) { // Vô hiệu hóa nếu trình duyệt không hỗ trợ
             voiceSearchBtn.disabled = true;
             voiceSearchBtn.textContent = 'No Voice API';
             voiceSearchBtn.style.backgroundColor = '#6c757d';
        }
        // --- KẾT THÚC NÚT VOICE MỚI ---

        const clearBtn = document.createElement('button');
        clearBtn.textContent = 'Xóa';
        clearBtn.className = 'clear-btn';
        clearBtn.style.cssText = 'flex: 1; padding: 8px; background-color: #f8f9fa; color: #333; border: 1px solid #ddd; cursor: pointer; border-radius: 4px;';

        buttonContainer.appendChild(optimizeBtn);
        buttonContainer.appendChild(screenshotBtn);
        buttonContainer.appendChild(flipBtn);
        buttonContainer.appendChild(voiceSearchBtn);
        buttonContainer.appendChild(clearBtn);
        
        const vecteezyContainer = document.createElement('div');
        // ... (Giữ nguyên) ...
        vecteezyContainer.className = 'vecteezy-container';
        vecteezyContainer.style.cssText = 'margin-top: 10px; padding-top: 10px; border-top: 1px solid #eee;';
        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.placeholder = 'Tìm kiếm trên Vecteezy...';
        searchInput.className = 'vecteezy-search-input';
        searchInput.style.cssText = 'width: calc(100% - 12px); padding: 5px; margin-bottom: 5px;';
        const searchButtons = document.createElement('div');
        searchButtons.style.cssText = 'display: flex; gap: 5px;';
        searchButtons.innerHTML = `
            <button class="vecteezy-search-btn" data-type="video" style="flex:1; background-color:#ff7e29; color: white; border:none; padding: 6px; border-radius: 3px; cursor: pointer;">Tìm Video</button>
            <button class="vecteezy-search-btn" data-type="photo" style="flex:1; background-color:#00c2a8; color: white; border:none; padding: 6px; border-radius: 3px; cursor: pointer;">Tìm Ảnh</button>
            <button class="vecteezy-search-btn" data-type="vector" style="flex:1; background-color:#ffc107; color: #212529; border:none; padding: 6px; border-radius: 3px; cursor: pointer;">Tìm Vector</button>
        `;
        const resultsDiv = document.createElement('div');
        resultsDiv.className = 'vecteezy-results';
        resultsDiv.style.cssText = 'margin-top: 10px; display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: 5px;';
        vecteezyContainer.appendChild(searchInput);
        vecteezyContainer.appendChild(searchButtons);
        vecteezyContainer.appendChild(resultsDiv);
        const videoContainer = document.createElement('div');
        videoContainer.className = 'video-container';
        const urlInput = document.createElement('input');
        urlInput.type = 'text';
        urlInput.className = 'external-url-input';
        urlInput.placeholder = 'Dán URL và click ra ngoài để lưu...';
        slotDiv.appendChild(originalTextP);
        slotDiv.appendChild(optimizedTextDiv);
        slotDiv.appendChild(buttonContainer);
        slotDiv.appendChild(vecteezyContainer);
        slotDiv.appendChild(videoContainer);
        slotDiv.appendChild(urlInput);
        return slotDiv;
    }
    // ==========================================================
    // [KẾT THÚC CHỈNH SỬA]
    // ==========================================================


    function updateSlotContent(slotId, data) {
        // ... (Giữ nguyên) ...
        const targetSlot = slotsContainer.querySelector(`[data-slot-id="${slotId}"]`);
        if (targetSlot) {
            const videoContainer = targetSlot.querySelector('.video-container');
            const urlInput = targetSlot.querySelector('.external-url-input');
            videoContainer.innerHTML = '';
            if (data && data.videoId) {
                let mediaElement;
                if (data.mediaFormat === 'image') {
                    mediaElement = document.createElement('img');
                    mediaElement.src = data.videoId;
                } else {
                    mediaElement = document.createElement('video');
                    mediaElement.src = data.videoId;
                    mediaElement.controls = true;
                    mediaElement.preload = "metadata";
                }
                mediaElement.className = "video-preview";
                const downloadButton = document.createElement('button');
                downloadButton.textContent = 'Tải xuống 📥';
                downloadButton.className = 'download-btn';
                downloadButton.dataset.url = data.videoId;
                videoContainer.appendChild(mediaElement);
                videoContainer.appendChild(downloadButton);
                if (data.videoId.startsWith('data:image/')) {
                    urlInput.value = '[Ảnh đã chụp - Dữ liệu Base64]';
                    urlInput.disabled = true;
                } else {
                    urlInput.value = data.videoId;
                    urlInput.disabled = false;
                }
            } else {
                urlInput.value = '';
                urlInput.disabled = false;
            }
        }
    }

    function updateFlipButtonState(slotId, flipState) {
        // ... (Giữ nguyên) ...
        const slotElement = slotsContainer.querySelector(`[data-slot-id="${slotId}"]`);
        if (slotElement) {
            const flipBtn = slotElement.querySelector('.flip-btn');
            if (flipBtn) {
                if (flipState === 0) {
                    flipBtn.textContent = 'Flip: BẬT';
                    flipBtn.style.backgroundColor = '#28a745';
                } else {
                    flipBtn.textContent = 'Flip: TẮT';
                    flipBtn.style.backgroundColor = '#6c757d';
                }
            }
        }
    }

    // --- NÚT TẠO KÊNH (Giữ nguyên) ---
    createSlotsBtn.addEventListener('click', () => {
        // 1. Lấy nội dung gốc
        let text = textInput.value;

        // Hành động này sẽ tải file data.srt chứa nội dung gốc về máy
        if (text.trim()) {
            console.log("Đang lưu file gốc data.srt...");
            downloadFile(text, "data.srt");
        }

        // --- [THÊM MỚI] LOGIC GỘP ---
        const mergeCheckbox = document.getElementById('merge-srt-checkbox');
        if (mergeCheckbox && mergeCheckbox.checked) {
            try {
                const originalCount = text.trim().split(/\n\s*\n/).length;
                
                // Gọi hàm gộp
                text = mergeSrtBlocks(text);
                
                const newCount = text.trim().split(/\n\s*\n/).length;
                console.log(`Đã gộp SRT: Giảm từ ${originalCount} xuống ${newCount} dòng.`);

                // Cập nhật lại ô input để người dùng thấy kết quả
                textInput.value = text; 
                chrome.storage.local.set({ srtText: text }); // Lưu lại vào storage
            } catch (e) {
                console.error("Lỗi khi gộp SRT:", e);
                alert("Có lỗi khi gộp SRT. Vui lòng kiểm tra định dạng.");
                return;
            }
        }
        // --- [KẾT THÚC THÊM MỚI] ---
        chrome.storage.local.remove(['jsonData', 'activeSlot', 'srtText', 'srtTextSecondary']);
        chrome.storage.local.set({ srtText: textInput.value });
        
        const secondaryText = textInputSecondary.value;
        if (secondaryText.trim() !== '') {
            chrome.storage.local.set({ srtTextSecondary: secondaryText });
        }

        downloadedSlots.clear();
        // const text = textInput.value;
        parsedSrtCache = parseSrtToSlots(text);
        const parsedSlots = parsedSrtCache; 
        const parsedSecondarySlots = parseSrtToSlots(secondaryText);

        if (parsedSlots.length === 0) {
            alert("Nội dung SRT chính không hợp lệ hoặc không tìm thấy kênh nào.");
            return;
        }
        slotsContainer.innerHTML = '';
        const initialJsonData = [];
        const totalSlots = parsedSlots.length;

        parsedSlots.forEach((slotData, index) => {
            const slotId = `cut_${index + 1}`;
            const displayText = `${index + 1}/${totalSlots}. ${slotData.text}`;
            const secondarySlotText = (parsedSecondarySlots[index]) ? parsedSecondarySlots[index].text : '';
            const slotElement = createSlotElement(slotId, displayText, secondarySlotText);
            slotsContainer.appendChild(slotElement);

            initialJsonData.push({
                id: slotId,
                videoId: "",
                flip: 1,
                select: 1, 
                mediaFormat: "video",
                originalText: slotData.text.trim(),
                secondaryText: secondarySlotText.trim(),
                optimizedText: slotData.text.trim() // Tạm thời dùng text gốc
            });
        });

        // Gửi dữ liệu lên background
        chrome.runtime.sendMessage({
            command: 'initializeData',
            data: initialJsonData
        });

        // Tối ưu hàng loạt
        startBatchOptimization(initialJsonData);
        
        updateJsonDisplay(initialJsonData);

    });

    // --- CÁC NÚT DOWNLOAD (Giữ nguyên) ---
    downloadAllBtn.addEventListener('click', () => {
        // ... (Giữ nguyên) ...
        chrome.runtime.sendMessage({ command: 'getAllData' }, (response) => {
            if (response && response.data && response.data.length > 0) {
                for (const slotData of response.data) {
                    if (slotData.videoId && slotData.videoId.trim() !== "") {
                        chrome.runtime.sendMessage({
                            command: 'downloadVideo',
                            url: slotData.videoId,
                            slotId: slotData.id
                        });
                    }
                }
            }
        });
    });

    // --- CẬP NHẬT NÚT DOWNLOAD JSON ---
    downloadJsonBtn.addEventListener('click', () => {
        const srtText = textInput.value.trim();
        if (!srtText) { alert('Vui lòng nhập dữ liệu SRT.'); return; }
        
        const srtData = parseSrtToSlots(srtText);
        
        chrome.runtime.sendMessage({ command: 'getAllData' }, (response) => {
            if (!response || !response.data) { alert('Không thể lấy dữ liệu video.'); return; }
            
            const videoData = response.data;
            
            if (srtData.length !== videoData.length) {
                alert(`Số lượng kênh SRT (${srtData.length}) không khớp (${videoData.length}). Vui lòng tạo lại kênh.`);
                return;
            }

            let shortScenesCount = 0; // Biến đếm số cảnh ngắn

            const cuts = videoData.map((entry, i) => {
                const currentRange = srtData[i];
                const nextRange = srtData[i + 1];
                
                // 1. Lấy thời gian gốc
                let finalEnd = nextRange ? nextRange.start : currentRange.end;

                // 2. Tính toán duration
                const startSec = convertSrtTimeToSeconds(currentRange.start);
                let endSec = convertSrtTimeToSeconds(finalEnd);
                let duration = endSec - startSec;

                // ===========================================================
                // [MỚI] NẾU DÀI HƠN 9 GIÂY -> CẮT VỀ 9 GIÂY
                // ===========================================================
                if (duration > 9) {
                    console.log(`Cut ${entry.id} dài ${duration}s -> Cắt xuống 9s.`);
                    endSec = startSec + 9;           // Đặt thời gian kết thúc mới = start + 9
                    duration = 9;                    // Cập nhật lại duration
                    finalEnd = formatSecondsToSrtTime(endSec); // Chuyển đổi lại thành chuỗi SRT
                }
                // ===========================================================

                // Tạo object item
                const item = {
                    id: entry.id,
                    start: currentRange.start,
                    end: finalEnd, // Dùng finalEnd đã được xử lý (nếu > 9s thì đã bị cắt)
                    videoId: entry.videoId,
                    flip: (entry.flip !== undefined) ? entry.flip : 1,
                    select: entry.select || 0,
                    mediaFormat: 'video',
                    text: entry.optimizedText
                };

                // Logic cũ: Nếu thời lượng < 4 giây, thêm thuộc tính cutScene
                if (duration < 4) {
                    item.cutScene = 1;
                    shortScenesCount++;
                }

                return item;
            });

            console.log(`Đã phát hiện ${shortScenesCount} cảnh dưới 5 giây.`);

            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const blob = new Blob([JSON.stringify(cuts, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `media_cuts_${timestamp}.json`;
            a.click();
            URL.revokeObjectURL(url);
        });
    });

    // --- HÀM LƯU FILE (Tương tự việc Python write file) ---
    function downloadFile(content, filename) {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    // ==========================================================
    // [CHỈNH SỬA] TÁI CẤU TRÚC LOGIC KÍCH HOẠT SLOT
    // ==========================================================

    /**
     * Hàm này xử lý việc kích hoạt một slot, phát âm thanh và gửi lệnh tìm kiếm
     * @param {string} slotId - ID của slot (ví dụ: 'cut_1')
     * @param {string} searchQuery - Từ khóa để tìm kiếm trên Canva
     */
    function activateSlotAndSearch(slotId, searchQuery) {
        const slot = slotsContainer.querySelector(`[data-slot-id="${slotId}"]`);
        if (!slot) return;
        
        // 1. Xử lý slot active trước đó (tải xuống)
        const previousActiveSlot = slotsContainer.querySelector('.slot.active');
        if (previousActiveSlot && previousActiveSlot.dataset.slotId !== slotId) {
            const previousSlotId = previousActiveSlot.dataset.slotId;
            if (!downloadedSlots.has(previousSlotId)) {
                const downloadBtn = previousActiveSlot.querySelector('.download-btn');
                if (downloadBtn && downloadBtn.dataset.url && downloadBtn.dataset.url.trim() !== "") {
                    chrome.runtime.sendMessage({ command: 'downloadVideo', url: downloadBtn.dataset.url, slotId: previousSlotId });
                    downloadedSlots.add(previousSlotId);
                }
            }
        }

        // 2. Cập nhật UI
        slotsContainer.querySelectorAll('.slot').forEach(s => s.classList.remove('active'));
        slot.classList.add('active');

        // 4. Gửi lệnh cho background
        chrome.runtime.sendMessage({
            command: 'setActiveSlot',
            slotId: slotId
        });

        // 5. Gửi lệnh Xóa media
        chrome.runtime.sendMessage({
            command: 'clickDeleteButton'
        });

        // 6. Gửi lệnh Tìm kiếm (với từ khóa được cung cấp)
        if (searchQuery && searchQuery.trim() !== '') {
            console.log(`Gửi lệnh tìm kiếm: ${searchQuery}`);
            chrome.runtime.sendMessage({
                command: 'executeCanvaSearch',
                query: searchQuery
            });
        } else {
            console.log('Không có từ khóa, chỉ xóa media.');
        }
    }


    // --- TRÌNH XỬ LÝ CLICK CHÍNH ---
    slotsContainer.addEventListener('click', async (event) => {
        const target = event.target;
        const slot = target.closest('.slot');
        if (!slot) return;
        const slotId = slot.dataset.slotId;

        // Xóa mọi thông báo AI-click cũ khi tương tác với slot
        const oldStatusP = slot.querySelector('.click-status-display');
        if (oldStatusP) {
            oldStatusP.remove();
        }

        if (target.classList.contains('vecteezy-search-btn')) {
            event.preventDefault();
            
            // 1. Xác định loại media (video, photo, vector) từ data-type của nút
            const mediaType = target.dataset.type;

            // 2. Gọi hàm thông minh đã có Cache
            // Lưu ý: Hàm handleVecteezySearch cần sửa lại một chút để lấy đúng input
            // (Xem phần sửa hàm bên dưới để đồng bộ)
            handleVecteezySearch(mediaType, target); 
            
            return;
        }

        if (target.classList.contains('vecteezy-result-item')) {
            const mediaUrl = target.dataset.mediaUrl;
            
            // 1. Gửi dữ liệu cập nhật
            chrome.runtime.sendMessage({ command: 'updateJsonData', slotId: slotId, videoId: mediaUrl });
            
            // 2. Xóa kết quả tìm kiếm (làm gọn giao diện)
            const resultsContainer = target.closest('.vecteezy-results');
            if (resultsContainer) { resultsContainer.innerHTML = ''; }

            // 3. [MỚI] Cuộn mượt Slot về giữa màn hình
            // Dùng setTimeout nhỏ để đợi giao diện thu gọn lại xong mới cuộn -> chính xác hơn
            setTimeout(() => {
                if (slot) {
                    slot.scrollIntoView({ 
                        behavior: 'smooth', 
                        block: 'center' 
                    });
                    
                    // (Tùy chọn) Thêm hiệu ứng nháy viền để dễ nhìn thấy slot đang chọn
                    slot.style.transition = "box-shadow 0.3s";
                    slot.style.boxShadow = "0 0 10px 2px #28a745"; // Viền xanh lá
                    setTimeout(() => {
                        slot.style.boxShadow = "none";
                    }, 1000);
                }
            }, 100);

            return;
        }

        if (target.classList.contains('optimized-text-display')) {
            // ... (Giữ nguyên logic sao chép) ...
            const textToCopy = target.textContent;
            navigator.clipboard.writeText(textToCopy).then(() => {
                const originalText = target.textContent;
                target.textContent = '✅ Đã sao chép!';
                target.style.backgroundColor = '#d4edda';
                setTimeout(() => {
                    target.textContent = originalText;
                    target.style.backgroundColor = '#e6ffec';
                }, 1500);
            }).catch(err => { console.error('Lỗi sao chép: ', err); alert('Sao chép thất bại!'); });
            return;
        }

        if (target.classList.contains('download-btn')) {
            // ... (Giữ nguyên) ...
            chrome.runtime.sendMessage({ command: 'downloadVideo', url: target.dataset.url, slotId: slotId });
            return;
        }

        if (target.classList.contains('flip-btn')) {
            // ... (Giğu nguyên) ...
            chrome.runtime.sendMessage({ command: 'toggleFlip', slotId: slotId });
            return;
        }

        if (target.classList.contains('screenshot-btn')) {
            // ... (Giữ nguyên) ...
            if (!slot.classList.contains('active')) {
                alert('Vui lòng chọn kênh này (click vào dòng chữ) trước khi chụp ảnh.');
                return;
            }
            chrome.runtime.sendMessage({ command: 'captureScreenshot' });
            return;
        }

        if (target.classList.contains('optimize-btn')) {
             // ... (Giữ nguyên - Tối ưu thủ công 1 slot) ...
            target.textContent = 'Đang xử lý...';
            target.disabled = true;
            target.style.backgroundColor = '#6c757d';
            chrome.runtime.sendMessage({ command: 'optimizeText', slotId: slotId });
            return;
        }

        // ==========================================================
        // [THÊM MỚI] XỬ LÝ NÚT VOICE MỚI
        // ==========================================================
        if (target.classList.contains('voice-search-btn')) {
            if (!SpeechRecognition) {
                alert("Trình duyệt không hỗ trợ Speech API.");
                return;
            }

            if (isRecognizing) {
                // Nếu đang ghi âm, nhấn nút sẽ dừng lại
                sendMessageToContentScript({ command: "stop-speech" });
                resetVoiceUI("Đã dừng."); // Tạm thời
            } else {
                // Nếu không ghi âm, bắt đầu
                isRecognizing = true;
                voiceSearchSlotId = slotId; // Lưu lại slot ID
                
                // Reset tất cả các nút khác (nếu có)
                document.querySelectorAll('.voice-search-btn').forEach((btn, i) => {
                    const currentSlotId = `cut_${i + 1}`;
                    if (currentSlotId !== slotId) {
                         btn.textContent = 'Tìm Voice';
                         btn.style.backgroundColor = '#28a745';
                         btn.disabled = false;
                    }
                });

                // Cập nhật nút hiện tại
                target.textContent = 'Đang nghe... 🛑';
                target.style.backgroundColor = '#dc3545'; // Màu đỏ
                
                // Gửi lệnh bắt đầu cho content.js
                sendMessageToContentScript({ command: "start-speech" });
            }
            return; // Dừng xử lý click tại đây
        }
        // ==========================================================
        // [KẾT THÚC THÊM MỚI]
        // ==========================================================

        if (target.classList.contains('clear-btn')) {
            chrome.runtime.sendMessage({
                command: 'updateJsonData',
                slotId: slotId,
                videoId: "" // Gửi chuỗi rỗng để xóa dữ liệu
            });
            return;
        }

        // --- LOGIC KHI KÍCH HOẠT KÊNH (Click vào text) ---
        if (target.matches('.slot-text') && !slot.classList.contains('active')) {
            const optimizedText = slot.querySelector('.optimized-text-display').textContent.trim();
            
            // Gọi hàm tái cấu trúc
            activateSlotAndSearch(slotId, optimizedText);
        }
    });
    // ==========================================================
    // [KẾT THÚC CHỈNH SỬA]
    // ==========================================================

    slotsContainer.addEventListener('blur', (event) => {
        if (event.target.classList.contains('external-url-input')) {
            const input = event.target;
            const slot = input.closest('.slot');
            const slotId = slot.dataset.slotId;
            const newUrl = input.value.trim();
            chrome.runtime.sendMessage({
                command: 'updateJsonData',
                slotId: slotId,
                videoId: newUrl
            });
        }
    }, true);

    slotsContainer.addEventListener('keydown', (event) => {
        if (event.target.classList.contains('vecteezy-search-input') && event.key === 'Enter') {
            event.preventDefault();
            const searchContainer = event.target.closest('.vecteezy-container');
            if (searchContainer) {
                const videoButton = searchContainer.querySelector('.vecteezy-search-btn[data-type="video"]');
                if (videoButton) {
                    videoButton.click();
                }
            }
        }
    });

    // --- THÊM MỚI: Lắng nghe phím tắt Alt để tìm kiếm bằng giọng nói ---
    document.addEventListener('keydown', (event) => {
        // Kiểm tra chỉ phím Alt (AltLeft hoặc AltRight)
        if (event.key === 'Alt') {
            event.preventDefault(); // Ngăn hành vi mặc định của trình duyệt (quan trọng)

            // 1. Tìm kênh (slot) đang active
            const activeSlot = slotsContainer.querySelector('.slot.active');
            if (!activeSlot) {
                console.warn("Không có kênh nào đang active để tìm voice.");
                return;
            }

            // 2. Tìm nút "Tìm Voice" trong kênh đó
            const voiceBtn = activeSlot.querySelector('.voice-search-btn');
            
            // 3. Giả lập một cú click
            if (voiceBtn && !voiceBtn.disabled) {
                console.log('Kích hoạt tìm voice bằng phím tắt (Alt)');
                voiceBtn.click();
            }
        }
    });
    // --- KẾT THÚC THÊM MỚI ---

    // ==========================================================
    // [CHỈNH SỬA] TRÌNH LẮNG NGHE TIN NHẮN (THÊM XỬ LÝ VOICE)
    // ==========================================================
    chrome.runtime.onMessage.addListener((message) => {

        const warningBox = document.getElementById('connection-warning');

        // 1. Hiện cảnh báo khi background báo lỗi kết nối
        if (message.command === 'show-connection-error') {
            if (warningBox) {
                // SỬ DỤNG 'flex' thay vì 'block' để căn giữa nội dung
                warningBox.style.display = 'flex';
                // Bạn có thể chỉnh con số 5000 thành 3000 (3s) tùy ý
                setTimeout(() => {
                    warningBox.style.display = 'none';
                }, 5000);
            }
        }

        // --- 1. Cập nhật UI (Giữ nguyên) ---
        if (message.command === 'updateSlot') { 
            updateSlotContent(message.slotId, message.data);
            chrome.runtime.sendMessage({ command: 'getAllData' }, (response) => {
                if (response && response.data) updateJsonDisplay(response.data);
            });
        }
        if (message.command === 'updateAllData') { 
            updateJsonDisplay(message.data);
            message.data.forEach(slot => {
                updateFlipButtonState(slot.id, slot.flip);
            });
        }
        if (message.command === 'updateOptimizedText') { 
            const slotElement = slotsContainer.querySelector(`[data-slot-id="${message.slotId}"]`);
            if (slotElement) {
                const optimizedDiv = slotElement.querySelector('.optimized-text-display');
                const optimizeBtn = slotElement.querySelector('.optimize-btn');
                optimizedDiv.textContent = message.newText;
                optimizedDiv.style.display = 'block';
                if (message.fullData) { updateJsonDisplay(message.fullData); }
                if (optimizeBtn) {
                    optimizeBtn.textContent = 'Tối ưu';
                    optimizeBtn.disabled = false;
                    optimizeBtn.style.backgroundColor = '#17a2b8';
                }
            }
        }

        // --- 2. Xử lý UI cho Lỗi (Giữ nguyên) ---
        if (message.command === 'optimizationError') {
            const slotElement = slotsContainer.querySelector(`[data-slot-id="${message.slotId}"]`);
            if (slotElement) {
                const optimizeBtn = slotElement.querySelector('.optimize-btn');
                if (optimizeBtn) {
                    optimizeBtn.textContent = 'Lỗi! Thử lại';
                    optimizeBtn.disabled = false;
                    optimizeBtn.style.backgroundColor = '#dc3545';
                }
            }
        }
        
        // ==========================================================
        // [THÊM MỚI] XỬ LÝ PHẢN HỒI TỪ VOICE
        // ==========================================================
        
        // Khi content.js báo đã nhận diện xong (và đã nhấn Enter)
        if (message.command === 'speech-ended') {
            if (voiceSearchSlotId) {
                // --- [THÊM MỚI] GHI VÀO Ô INPUT VECTEEZY ---
                const slotEl = document.querySelector(`.slot[data-slot-id="${voiceSearchSlotId}"]`);
                if (slotEl) {
                    const vecteezyInput = slotEl.querySelector('.vecteezy-search-input');
                    if (vecteezyInput) {
                        vecteezyInput.value = message.text; // Ghi nội dung giọng nói vào input
                    }
                }
                // --------------------------------------------

                 // Kích hoạt slot và tìm kiếm bằng giọng nói (Logic cũ vẫn giữ nguyên để search Canva)
                activateSlotAndSearch(voiceSearchSlotId, message.text);
            }
            resetVoiceUI(); // Reset về bình thường
        }
        
        // Khi content.js báo có lỗi
        if (message.command === 'speech-error') {
            let errorMsg = "Lỗi! Thử lại.";
            switch (message.error) {
                case 'not-allowed':
                case 'service-not-allowed':
                    errorMsg = "Lỗi: Bạn cần cấp quyền micro cho Canva.com 🔒";
                    alert(errorMsg);
                    break;
                case 'no-speech':
                    errorMsg = "Không nghe thấy giọng nói.";
                    break;
                case 'network':
                    errorMsg = "Lỗi mạng.";
                    break;
                case 'audio-capture':
                    errorMsg = "Lỗi micro.";
                    break;
                case 'target-not-found':
                     errorMsg = "Lỗi: Không tìm thấy ô tìm kiếm trên trang.";
                     break;
            }
            resetVoiceUI(errorMsg);
        }
        // ==========================================================
        // [KẾT THÚC THÊM MỚI]
        // ==========================================================

    });

    // Khởi tạo lại giao diện khi mở panel (Giữ nguyên)
    chrome.runtime.sendMessage({
        command: 'getAllData'
    }, (response) => {
        if (response && response.data && response.data.length > 0) {
            updateJsonDisplay(response.data);
            if (slotsContainer.children.length === 0 && textInput.value.trim() !== '') {
                parsedSrtCache = parseSrtToSlots(textInput.value);
                const totalSlots = response.data.length;
                response.data.forEach((slotData, index) => {
                    const displayText = `${index + 1}/${totalSlots}. ${slotData.originalText}`;
                    const slotElement = createSlotElement(slotData.id, displayText, slotData.secondaryText);
                    if (slotData.optimizedText && slotData.optimizedText !== slotData.originalText) {
                        const optimizedDiv = slotElement.querySelector('.optimized-text-display');
                        optimizedDiv.textContent = slotData.optimizedText;
                        optimizedDiv.style.display = 'block';
                    }
                    slotsContainer.appendChild(slotElement);
                });
            }
            for (const slotData of response.data) {
                if (slotData && slotData.id) {
                    updateSlotContent(slotData.id, slotData);
                    updateFlipButtonState(slotData.id, slotData.flip);
                }
            }
            const activeSlot = response.activeSlot || 'cut_1';
            const activeElement = slotsContainer.querySelector(`[data-slot-id="${activeSlot}"]`);
            if (activeElement) {
                slotsContainer.querySelectorAll('.slot').forEach(s => s.classList.remove('active'));
                activeElement.classList.add('active');
            }
        }
    });

    // Tải lại SRT phụ đã lưu (Giữ nguyên)
    chrome.storage.local.get('srtTextSecondary', (result) => {
      if (result.srtTextSecondary) {
        textInputSecondary.value = result.srtTextSecondary;
      }
    });
});