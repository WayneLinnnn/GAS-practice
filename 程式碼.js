// 初始化 Firestore 實例
function getFirestore() {
  var scriptProperties = PropertiesService.getScriptProperties();
  
  var email = scriptProperties.getProperty('FIREBASE_EMAIL');
  var key = scriptProperties.getProperty('FIREBASE_KEY').replace(/\\n/g, '\n'); // 確保換行字元正確解析
  var projectId = scriptProperties.getProperty('FIREBASE_PROJECT_ID');
  
  return FirestoreApp.getFirestore(email, key, projectId);
}

// GET 請求：載入 HTML
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
                    .setTitle('GCP 驅動的 CRM 平台')
                    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// API：取得所有客戶
function getCustomers() {
  var firestore = getFirestore();
  // 讀取 'customers' 集合中的所有文件
  var documents = firestore.getDocuments('customers');
  
  var customers = [];
  for (var i = 0; i < documents.length; i++) {
    var doc = documents[i];
    var data = doc.obj;
    data.id = doc.name.split('/').pop(); // 取得文件 ID
    customers.push(data);
  }
  return customers;
}

// API：新增客戶
function addCustomer(customerData) {
  var firestore = getFirestore();
  
  var newCustomer = {
    name: customerData.name,
    email: customerData.email,
    phone: customerData.phone,
    company: customerData.company,
    status: customerData.status || 'Active',
    createdAt: new Date().toISOString()
  };

  // 寫入 Firestore 的 'customers' 集合
  firestore.createDocument('customers', newCustomer);
  return { success: true, message: '客戶建立成功！' };
}