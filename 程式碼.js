// 初始化 Firestore 實例
function getFirestore() {
  var scriptProperties = PropertiesService.getScriptProperties();
  var email = scriptProperties.getProperty('FIREBASE_EMAIL');
  var key = scriptProperties.getProperty('FIREBASE_KEY');
  var projectId = scriptProperties.getProperty('FIREBASE_PROJECT_ID');

  if (!email || !key || !projectId) {
    throw new Error('請先在 Apps Script 指令碼屬性設定 FIREBASE_EMAIL、FIREBASE_KEY 和 FIREBASE_PROJECT_ID。');
  }

  return FirestoreApp.getFirestore(email, key.replace(/\\n/g, '\n'), projectId);
}

// GET 請求：載入 HTML
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('洗衣與學號繡製客戶管理')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// API：取得所有收件紀錄
function getCustomers() {
  var documents = getFirestore().getDocuments('customers');
  var customers = [];

  for (var i = 0; i < documents.length; i++) {
    var doc = documents[i];
    var data = doc.obj || {};
    data.id = doc.name.split('/').pop();
    customers.push(data);
  }
  return customers;
}

function getBusinessDate(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function normalizeCustomer(customerData, legacyGarmentTypes) {
  if (!customerData || typeof customerData !== 'object') {
    throw new Error('請提供有效的收件資料。');
  }

  var name = String(customerData.name || '').trim();
  var phone = String(customerData.phone || '').trim();
  if (!name) {
    throw new Error('請填寫客戶姓名。');
  }
  if (!phone) {
    throw new Error('請填寫聯絡電話。');
  }

  var items = customerData.items;
  if (!Array.isArray(items)) {
    items = [{
      itemId: 'legacy-item-1',
      serviceType: customerData.serviceType || '洗衣',
      garmentType: customerData.garmentType || '',
      quantity: customerData.quantity || 1,
      amount: customerData.amount || 0,
      customization: customerData.notes || '',
      embroideryText: customerData.embroideryText || ''
    }];
  }
  if (items.length < 1 || items.length > 50) {
    throw new Error('每筆收件紀錄必須包含 1 至 50 個衣物品項。');
  }

  var allowedServiceTypes = [
    '洗衣', '電腦繡學號', '洗衣＋電腦繡學號',
    '改衣服', '改衣服+洗衣服', '改衣服+繡學號'
  ];
  var allowedGarmentTypes = [
    '短袖運動服', '長袖運動服', '短袖制服', '長袖制服', '西裝外套', '運動外套',
    '短褲', '長褲', '襯衫', '西裝褲', '短大衣', '羽絨外套', '裙子',
    '運動服', '制服', '外套'
  ];
  if (Array.isArray(legacyGarmentTypes)) {
    allowedGarmentTypes = allowedGarmentTypes.concat(legacyGarmentTypes);
  }
  var itemIds = {};
  var normalizedItems = items.map(function(item, index) {
    if (!item || typeof item !== 'object') {
      throw new Error('第 ' + (index + 1) + ' 個衣物品項格式無效。');
    }

    var itemId = String(item.itemId || ('legacy-item-' + (index + 1)));
    if (!/^[-a-zA-Z0-9_]{1,80}$/.test(itemId) || itemIds[itemId]) {
      throw new Error('衣物品項編號無效或重複。');
    }
    itemIds[itemId] = true;

    var serviceType = String(item.serviceType || '').trim();
    if (allowedServiceTypes.indexOf(serviceType) === -1) {
      throw new Error('第 ' + (index + 1) + ' 個品項請選擇有效的服務類型。');
    }
    var garmentType = String(item.garmentType || '').trim();
    if (!garmentType || garmentType.length > 150) {
      throw new Error('第 ' + (index + 1) + ' 個品項請選擇衣物種類。');
    }
    if (allowedGarmentTypes.indexOf(garmentType) === -1) {
      throw new Error('第 ' + (index + 1) + ' 個品項的衣物種類不支援。');
    }
    var quantity = Number(item.quantity);
    var amount = Number(item.amount || 0);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new Error('第 ' + (index + 1) + ' 個品項件數必須是 1 至 100 的整數。');
    }
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error('第 ' + (index + 1) + ' 個品項金額必須是 0 或以上的數字。');
    }

    return {
      itemId: itemId,
      serviceType: serviceType,
      garmentType: garmentType,
      quantity: quantity,
      amount: amount,
      customization: String(item.customization || '').trim(),
      embroideryText: String(item.embroideryText || '').trim(),
      attachments: []
    };
  });
  var totalQuantity = normalizedItems.reduce(function(total, item) {
    return total + item.quantity;
  }, 0);
  var totalAmount = normalizedItems.reduce(function(total, item) {
    return total + item.amount;
  }, 0);
  if (!Number.isFinite(totalAmount)) {
    throw new Error('品項金額總計超出有效範圍。');
  }
  var firstItem = normalizedItems[0];

  return {
    name: name,
    phone: phone,
    email: String(customerData.email || '').trim(),
    serviceType: firstItem.serviceType,
    school: String(customerData.school || '').trim(),
    garmentType: firstItem.garmentType,
    studentName: String(customerData.studentName || '').trim(),
    studentNumber: String(customerData.studentNumber || '').trim(),
    embroideryText: firstItem.embroideryText,
    quantity: totalQuantity,
    amount: totalAmount,
    items: normalizedItems,
    paid: customerData.paid === true || customerData.paid === 'true',
    notes: String(customerData.notes || '').trim()
  };
}

function getCustomerUploadFolder() {
  var properties = PropertiesService.getScriptProperties();
  var folderId = properties.getProperty('CUSTOMER_UPLOAD_FOLDER_ID');
  if (folderId) {
    return DriveApp.getFolderById(folderId);
  }

  var folder = DriveApp.createFolder('洗衣與學號繡製客戶附件');
  properties.setProperty('CUSTOMER_UPLOAD_FOLDER_ID', folder.getId());
  return folder;
}

function saveCustomerAttachments(uploadedFiles) {
  var files = uploadedFiles || [];
  if (!Array.isArray(files) || files.length > 5) {
    throw new Error('每次最多上傳 5 個附件。');
  }
  if (!files.length) {
    return [];
  }

  var allowedTypes = {
    'jpg': ['image/jpeg'],
    'jpeg': ['image/jpeg'],
    'png': ['image/png'],
    'gif': ['image/gif'],
    'webp': ['image/webp'],
    'bmp': ['image/bmp'],
    'tif': ['image/tiff'],
    'tiff': ['image/tiff'],
    'pdf': ['application/pdf'],
    'doc': ['application/msword'],
    'docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document']
  };
  var folder = getCustomerUploadFolder();
  var saved = [];

  try {
    files.forEach(function(upload) {
      if (!upload || typeof upload.name !== 'string' ||
          typeof upload.data !== 'string' || typeof upload.itemId !== 'string') {
        throw new Error('附件資料格式無效。');
      }

      var name = upload.name.split(/[\\/]/).pop();
      var extension = name.indexOf('.') === -1 ? '' : name.split('.').pop().toLowerCase();
      var mimeType = String(upload.mimeType || '').toLowerCase();
      var acceptedMimeTypes = allowedTypes[extension];
      if (!/^[-a-zA-Z0-9_]{1,80}$/.test(upload.itemId)) {
        throw new Error('附件所屬的衣物品項無效。');
      }
      if (!name || name.length > 200) {
        throw new Error('附件檔名無效或過長。');
      }
      if (!acceptedMimeTypes || acceptedMimeTypes.indexOf(mimeType) === -1) {
        throw new Error('「' + name + '」的檔案類型不支援，請上傳圖片、PDF 或 Word 檔。');
      }
      var bytes;
      try {
        bytes = Utilities.base64Decode(upload.data);
      } catch (error) {
        throw new Error('「' + name + '」的附件資料無法解碼。');
      }
      if (bytes.length < 1 || bytes.length > 4 * 1024 * 1024) {
        throw new Error('「' + name + '」超過單檔 4 MB 限制。');
      }

      var blob = Utilities.newBlob(bytes, mimeType, name);
      var driveFile = folder.createFile(blob);
      saved.push({
        id: driveFile.getId(),
        name: name,
        mimeType: mimeType,
        itemId: upload.itemId,
        url: driveFile.getUrl()
      });
    });
  } catch (error) {
    saved.forEach(function(file) {
      DriveApp.getFileById(file.id).setTrashed(true);
    });
    throw error;
  }

  return saved;
}

function validateUploadItemIds(uploadedFiles, items) {
  var files = uploadedFiles || [];
  var itemIds = {};
  items.forEach(function(item) {
    itemIds[item.itemId] = true;
  });
  files.forEach(function(file) {
    if (!file || !itemIds[file.itemId]) {
      throw new Error('附件對應的衣物品項不存在。');
    }
  });
}

// API：新增收件紀錄
function addCustomer(customerData, uploadedFiles) {
  var customer = normalizeCustomer(customerData);
  validateUploadItemIds(uploadedFiles, customer.items);
  var newAttachments = saveCustomerAttachments(uploadedFiles);
  var itemById = {};
  customer.items.forEach(function(item) {
    itemById[item.itemId] = item;
  });
  newAttachments.forEach(function(file) {
    if (!itemById[file.itemId]) {
      throw new Error('附件對應的衣物品項不存在。');
    }
    itemById[file.itemId].attachments.push(file);
  });
  customer.createdAt = new Date().toISOString();
  customer.businessDate = getBusinessDate(new Date());
  customer.updatedAt = customer.createdAt;
  customer.attachments = [];

  try {
    getFirestore().createDocument('customers', customer);
  } catch (error) {
    newAttachments.forEach(function(file) {
      DriveApp.getFileById(file.id).setTrashed(true);
    });
    throw error;
  }
  return { success: true, message: '收件紀錄新增成功！' };
}

// API：編輯收件紀錄
function updateCustomer(id, customerData, uploadedFiles) {
  var documentId = String(id || '').trim();
  if (!documentId || documentId.indexOf('/') !== -1) {
    throw new Error('無效的收件紀錄編號。');
  }

  var firestore = getFirestore();
  var existing = firestore.getDocument('customers/' + documentId);
  if (!existing) {
    throw new Error('找不到這筆收件紀錄，請重新整理後再試。');
  }

  var existingData = existing.obj || {};
  var legacyGarmentTypes = [];
  if (existingData.garmentType) legacyGarmentTypes.push(existingData.garmentType);
  (Array.isArray(existingData.items) ? existingData.items : []).forEach(function(item) {
    if (item.garmentType) legacyGarmentTypes.push(item.garmentType);
  });
  var customer = normalizeCustomer(customerData, legacyGarmentTypes);
  customer.createdAt = (existing.obj || {}).createdAt || new Date().toISOString();
  customer.businessDate = (existing.obj || {}).businessDate ||
    getBusinessDate(new Date(customer.createdAt));
  customer.updatedAt = new Date().toISOString();
  var existingAttachments = Array.isArray(existingData.attachments) ? existingData.attachments : [];
  var existingItems = Array.isArray(existingData.items) ? existingData.items : [];
  var existingItemsById = {};
  var existingAttachmentCount = existingAttachments.length;
  existingItems.forEach(function(item) {
    var itemAttachments = Array.isArray(item.attachments) ? item.attachments : [];
    existingAttachmentCount += itemAttachments.length;
    existingItemsById[item.itemId] = itemAttachments;
  });
  var normalizedIds = {};
  customer.items.forEach(function(item) {
    normalizedIds[item.itemId] = true;
  });
  existingItems.forEach(function(item) {
    var itemAttachments = Array.isArray(item.attachments) ? item.attachments : [];
    if (itemAttachments.length && !normalizedIds[item.itemId]) {
      throw new Error('請先移除品項附件後再刪除此衣物品項。');
    }
  });
  if (!existingItems.length && existingAttachments.length && customer.items.length !== 1) {
    throw new Error('此舊紀錄含有附件，請保留單一品項以避免遺失附件。');
  }
  if (existingAttachmentCount + (uploadedFiles || []).length > 5) {
    throw new Error('每筆收件紀錄最多保留 5 個附件。');
  }
  validateUploadItemIds(uploadedFiles, customer.items);
  var newAttachments = saveCustomerAttachments(uploadedFiles);
  customer.attachments = existingAttachments;
  var itemById = {};
  customer.items.forEach(function(item) {
    item.attachments = existingItemsById[item.itemId] || [];
    itemById[item.itemId] = item;
  });
  newAttachments.forEach(function(file) {
    if (!itemById[file.itemId]) {
      throw new Error('附件對應的衣物品項不存在。');
    }
    itemById[file.itemId].attachments.push(file);
  });
  try {
    firestore.updateDocument('customers/' + documentId, customer);
  } catch (error) {
    newAttachments.forEach(function(file) {
      DriveApp.getFileById(file.id).setTrashed(true);
    });
    throw error;
  }
  return { success: true, message: '收件紀錄更新成功！' };
}

// API：刪除收件紀錄
function deleteCustomer(id) {
  var documentId = String(id || '').trim();
  if (!documentId || documentId.indexOf('/') !== -1) {
    throw new Error('無效的收件紀錄編號。');
  }

  getFirestore().deleteDocument('customers/' + documentId);
  return { success: true, message: '收件紀錄已刪除。' };
}

function getCustomerArchiveFolder() {
  var properties = PropertiesService.getScriptProperties();
  var folderId = properties.getProperty('CUSTOMER_ARCHIVE_FOLDER_ID');
  if (folderId) {
    return DriveApp.getFolderById(folderId);
  }

  var folder = DriveApp.createFolder('洗衣與學號繡製客戶封存備份');
  properties.setProperty('CUSTOMER_ARCHIVE_FOLDER_ID', folder.getId());
  return folder;
}

function getCustomerRecordDate(customer) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(customer.businessDate || '')) {
    return customer.businessDate;
  }
  if (!customer.createdAt) return '';
  var date = new Date(customer.createdAt);
  return isNaN(date.getTime()) ? '' : getBusinessDate(date);
}

function getCustomerRecordAttachments(customer) {
  var attachments = Array.isArray(customer.attachments) ? customer.attachments.slice() : [];
  (Array.isArray(customer.items) ? customer.items : []).forEach(function(item) {
    if (Array.isArray(item.attachments)) {
      attachments = attachments.concat(item.attachments);
    }
  });
  var unique = {};
  return attachments.filter(function(file) {
    if (!file || !file.id || unique[file.id]) return false;
    unique[file.id] = true;
    return true;
  });
}

function createCustomerArchive(customer, documentId, cutoffDate) {
  var folder = getCustomerArchiveFolder();
  var attachmentBackups = [];
  var archiveFile = null;

  try {
    getCustomerRecordAttachments(customer).forEach(function(file) {
      var copy = DriveApp.getFileById(file.id).makeCopy(file.name || '客戶附件', folder);
      attachmentBackups.push({
        sourceFileId: file.id,
        archiveFileId: copy.getId(),
        name: file.name || '客戶附件'
      });
    });

    var archive = {
      archiveVersion: 1,
      archivedAt: new Date().toISOString(),
      reason: '容量估算達 80%，清理超過兩年的最舊紀錄',
      retentionCutoffDate: cutoffDate,
      customer: customer,
      attachmentBackups: attachmentBackups
    };
    var datePart = getCustomerRecordDate(customer) || 'unknown-date';
    var blob = Utilities.newBlob(
      JSON.stringify(archive, null, 2),
      MimeType.PLAIN_TEXT,
      'customer-' + datePart + '-' + documentId + '.json'
    );
    archiveFile = folder.createFile(blob);
  } catch (error) {
    attachmentBackups.forEach(function(file) {
      DriveApp.getFileById(file.archiveFileId).setTrashed(true);
    });
    throw new Error('封存失敗，原始紀錄未刪除：' + error.message);
  }

  return {
    archiveFileId: archiveFile.getId(),
    sourceAttachmentIds: attachmentBackups.map(function(file) { return file.sourceFileId; })
  };
}

function getCapacityCleanupStatus() {
  var properties = PropertiesService.getScriptProperties();
  var lastResult = properties.getProperty('LAST_CAPACITY_CLEANUP_RESULT');
  return {
    enabled: properties.getProperty('CAPACITY_CLEANUP_ENABLED') === 'true',
    lastRunAt: properties.getProperty('LAST_CAPACITY_CLEANUP_AT') || '',
    lastResult: lastResult ? JSON.parse(lastResult) : null
  };
}

function setupCapacityCleanup() {
  var properties = PropertiesService.getScriptProperties();
  var triggers = ScriptApp.getProjectTriggers();
  var hasTrigger = triggers.some(function(trigger) {
    return trigger.getHandlerFunction() === 'runCapacityCleanup';
  });

  if (!hasTrigger) {
    ScriptApp.newTrigger('runCapacityCleanup').timeBased().everyDays(1).atHour(3).create();
  }
  properties.setProperty('CAPACITY_CLEANUP_ENABLED', 'true');
  return getCapacityCleanupStatus();
}

function disableCapacityCleanup() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'runCapacityCleanup') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  PropertiesService.getScriptProperties().setProperty('CAPACITY_CLEANUP_ENABLED', 'false');
  return getCapacityCleanupStatus();
}

function runCapacityCleanup() {
  var properties = PropertiesService.getScriptProperties();
  var result = {
    status: 'skipped',
    estimatedBytes: 0,
    archivedAndDeleted: 0,
    errors: []
  };
  if (properties.getProperty('CAPACITY_CLEANUP_ENABLED') !== 'true') {
    result.message = '自動封存清理未啟用。';
    return result;
  }

  var freeTierBytes = 1024 * 1024 * 1024;
  var warningBytes = freeTierBytes * 0.8;
  var targetBytes = freeTierBytes * 0.7;
  var maxDeletesPerRun = 20;
  var now = new Date();
  var cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - 2);
  var cutoffDate = getBusinessDate(cutoff);
  var firestore = getFirestore();
  var documents = firestore.getDocuments('customers');
  var records = documents.map(function(document) {
    var data = document.obj || {};
    var serialized = JSON.stringify(data);
    return {
      id: document.name.split('/').pop(),
      data: data,
      date: getCustomerRecordDate(data),
      estimatedBytes: Utilities.newBlob(serialized).getBytes().length
    };
  });
  var estimatedBytes = records.reduce(function(total, record) {
    return total + record.estimatedBytes;
  }, 0);
  result.estimatedBytes = estimatedBytes;
  result.cutoffDate = cutoffDate;

  if (estimatedBytes < warningBytes) {
    result.status = 'below-threshold';
    result.message = '估算容量低於 80%，未清理資料。';
  } else {
    result.status = 'warning';
    result.message = '估算容量達到 80%；只清理建立日期早於兩年保留期限的紀錄。';
    var eligible = records.filter(function(record) {
      return record.date && record.date < cutoffDate;
    }).sort(function(a, b) {
      return a.date.localeCompare(b.date);
    });

    if (!eligible.length) {
      result.status = 'no-expired-records';
      result.message = '容量估算已達警戒值，但沒有超過兩年保留期限的紀錄；未刪除任何資料。';
    } else {
      for (var i = 0; i < eligible.length &&
          estimatedBytes > targetBytes && result.archivedAndDeleted < maxDeletesPerRun; i++) {
        var record = eligible[i];
        try {
          var archive = createCustomerArchive(record.data, record.id, cutoffDate);
          firestore.deleteDocument('customers/' + record.id);
          var attachmentErrors = [];
          archive.sourceAttachmentIds.forEach(function(fileId) {
            try {
              DriveApp.getFileById(fileId).setTrashed(true);
            } catch (error) {
              attachmentErrors.push(error.message);
            }
          });
          result.archivedAndDeleted += 1;
          estimatedBytes -= record.estimatedBytes;
          if (attachmentErrors.length) {
            result.errors.push({
              recordId: record.id,
              message: 'Firestore 紀錄已封存並刪除，但部分原附件未能移至垃圾桶：' +
                attachmentErrors.join('; ')
            });
          }
        } catch (error) {
          result.errors.push({ recordId: record.id, message: error.message });
          break;
        }
      }

      result.estimatedBytes = Math.max(0, estimatedBytes);
      if (result.archivedAndDeleted) {
        result.status = result.errors.length ? 'completed-with-errors' : 'completed';
        result.message = '已封存並清理 ' + result.archivedAndDeleted +
          ' 筆超過兩年的最舊紀錄；每次最多清理 20 筆，剩餘資料會在下次排程再檢查。';
      } else if (result.errors.length) {
        result.status = 'failed';
        result.message = '自動封存清理失敗，未完成紀錄刪除；請檢查錯誤並查看封存資料夾。';
      } else {
        result.status = 'threshold-not-reduced';
        result.message = '已無其他可清理的兩年以上紀錄，未刪除較新的資料。';
      }
    }
  }

  properties.setProperty('LAST_CAPACITY_CLEANUP_AT', new Date().toISOString());
  properties.setProperty('LAST_CAPACITY_CLEANUP_RESULT', JSON.stringify(result));
  Logger.log(JSON.stringify(result));
  return result;
}
