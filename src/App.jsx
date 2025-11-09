import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, onSnapshot, collection, query, where, addDoc, updateDoc, deleteDoc, setDoc, getDocs } from 'firebase/firestore';
import { setLogLevel } from 'firebase/firestore';
// Asumsi library jsPDF dan html2canvas dimuat melalui CDN di lingkungan Canvas, 
// seperti <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
// dan <script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js"></script>

// --- KONSTANTA & DATA DUMMY (SESUAI PERMINTAAN) ---

// Variabel global dari lingkungan Canvas (WAJIB DIGUNAKAN)
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : null;
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

// Mengatur log level untuk debugging Firestore
if (typeof setLogLevel === 'function') {
  setLogLevel('debug');
}

// Data Dummy untuk Dropdown
const MOCK_PLACES = ["Jakarta (Pusat BKN)", "Bandung (Kantor Regional III)", "Surabaya (Kantor Regional II)", "Medan (Kantor Regional VI)"];
const MOCK_INSTANSI = ["Kementerian A", "Pemerintah Provinsi B", "Pemerintah Kota C", "Lembaga D"];
const MOCK_NAMA_PENYELENGGARA = [
  { name: "Slamet Santoso", nip: "198001012005011001" },
  { name: "Budi Cahyono", nip: "198505152010032002" },
  { name: "Dewi Lestari", nip: "199009202015072003" },
];

const MAX_IMAGE_SIZE_MB = 1;
const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024;

// Skema awal untuk Form ProASN
const initialReportState = {
  tanggalPelaksanaan: '', // Date
  tempat: '', // Dropdown
  instansi: '', // Dropdown
  jumlahSesi: 1, // Number
  detailSesi: [{ sesi: 1, jumlahHadir: 0 }], // Array
  catatan: ['', '', ''], // Array of 3 texts
  timPenyelenggaraNama: MOCK_NAMA_PENYELENGGARA[0].name, // Dropdown for BKN team
  timPenyelenggaraNIP: MOCK_NAMA_PENYELENGGARA[0].nip,
  pimpinanInstansiNama: '', // Text input for local team
  pimpinanInstansiNIP: '', // Text input
  ttdInstansiKota: MOCK_INSTANSI[0], // Dropdown for local team
  dokumentasi: Array(10).fill(''), // 10 base64 images
  signedDocument: null, // base64 string for signed PDF
};

// --- KOMPONEN INPUT KUSTOM ---

// Komponen untuk memilih dan mengkonversi gambar ke Base64 dengan validasi ukuran 1MB
const ImageUploader = ({ label, index, value, onChange }) => {
  const [error, setError] = useState(null);

  const handleFileChange = (e) => {
    setError(null);
    const file = e.target.files[0];
    if (!file) {
      onChange(index, '');
      return;
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      setError(`Ukuran file melebihi batas ${MAX_IMAGE_SIZE_MB}MB.`);
      onChange(index, '');
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      onChange(index, reader.result);
    };
    reader.onerror = () => {
      setError('Gagal membaca file.');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="p-3 border border-gray-200 rounded-lg shadow-sm bg-white/70">
      <label className="block text-sm font-medium text-gray-700 mb-2">{label}</label>
      {value ? (
        <div className="mb-2 relative">
          <img src={value} alt="Preview" className="w-full h-32 object-cover rounded-md border border-indigo-300" />
          <button
            onClick={() => onChange(index, '')}
            className="absolute top-1 right-1 bg-red-500 text-white rounded-full p-1 text-xs hover:bg-red-600 transition-colors"
          >
            Hapus
          </button>
        </div>
      ) : (
        <input
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="block w-full text-sm text-gray-900 border border-gray-300 rounded-lg cursor-pointer bg-gray-50 focus:outline-none"
        />
      )}
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
};

// --- FUNGSI UTAMA PDF GENERATION (DIBUTUHKAN LIBRARIES EKSTERNAL) ---

const generatePDF = async (reportData, containerId) => {
  if (typeof window.html2canvas === 'undefined' || typeof window.jspdf === 'undefined' || typeof window.jspdf.jsPDF === 'undefined') {
    alert("Library jsPDF atau html2canvas belum dimuat. Tidak dapat membuat PDF.");
    return;
  }
  const { jsPDF } = window.jspdf;
  const input = document.getElementById(containerId);
  
  if (!input) {
      console.error("Elemen container PDF tidak ditemukan.");
      return;
  }

  // Sembunyikan elemen yang tidak perlu dicetak (misalnya tombol)
  const nonPrintable = input.querySelectorAll('.non-printable');
  nonPrintable.forEach(el => el.style.display = 'none');

  try {
    const canvas = await window.html2canvas(input, { scale: 2, logging: false });
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF('p', 'mm', 'a4');
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();
    const imgHeight = canvas.height * pdfWidth / canvas.width;
    let position = 0;

    // Tambahkan gambar ke PDF, pecah jika lebih dari satu halaman
    pdf.addImage(imgData, 'PNG', 0, position, pdfWidth, imgHeight);

    let heightLeft = imgHeight - pdfHeight;
    let page = 2;

    while (heightLeft >= 0) {
      position = heightLeft - imgHeight;
      pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, position, pdfWidth, imgHeight);
      heightLeft -= pdfHeight;
      page++;
    }

    pdf.save(`BeritaAcara_ProASN_${reportData.instansi}_${reportData.tanggalPelaksanaan}.pdf`);
  } catch (error) {
    console.error("Gagal membuat PDF:", error);
    alert("Terjadi kesalahan saat membuat PDF. Lihat konsol untuk detail.");
  } finally {
    // Tampilkan kembali elemen yang disembunyikan
    nonPrintable.forEach(el => el.style.display = 'block');
  }
};


// --- FIREBASE HOOK & UTILITAS ---

const useFirebase = () => {
  const [db, setDb] = useState(null);
  const [auth, setAuth] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    if (!firebaseConfig) {
      console.error("Konfigurasi Firebase tidak tersedia.");
      return;
    }

    const app = initializeApp(firebaseConfig);
    const firestore = getFirestore(app);
    const authInstance = getAuth(app);
    setDb(firestore);
    setAuth(authInstance);

    const unsubscribe = onAuthStateChanged(authInstance, async (user) => {
      if (user) {
        setUserId(user.uid);
        setIsAuthReady(true);
      } else {
        // Coba otentikasi
        if (initialAuthToken) {
          try {
            await signInWithCustomToken(authInstance, initialAuthToken);
          } catch (e) {
            console.error("Gagal sign-in dengan custom token:", e);
            // Fallback ke anonim jika custom token gagal
            try {
              const anonUser = await signInAnonymously(authInstance);
              setUserId(anonUser.user.uid);
            } catch (eAnon) {
              console.error("Gagal sign-in anonim:", eAnon);
              setUserId(null); // Gagal otentikasi
            }
          }
        } else {
          try {
            const anonUser = await signInAnonymously(authInstance);
            setUserId(anonUser.user.uid);
          } catch (eAnon) {
            console.error("Gagal sign-in anonim:", eAnon);
            setUserId(null); // Gagal otentikasi
          }
        }
        setIsAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  return { db, auth, userId, isAuthReady };
};

// --- VIEWS ---

// Komponen template Berita Acara (digunakan untuk Preview dan PDF)
const ReportTemplate = ({ data, isPreview = false }) => {
  const today = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const selectedPenyelenggara = MOCK_NAMA_PENYELENGGARA.find(p => p.name === data.timPenyelenggaraNama) || { nip: data.timPenyelenggaraNIP };

  const getDayAndDate = (dateString) => {
    if (!dateString) return "(Tanggal belum diisi)";
    try {
      const date = new Date(dateString);
      const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
      return date.toLocaleDateString('id-ID', options);
    } catch {
      return "(Tanggal tidak valid)";
    }
  };

  const documentationLabels = [
    "Saat Registrasi (1/2)", "Saat Registrasi (2/2)",
    "Saat Pengerjaan Tes Sesi 1 (1/2)", "Saat Pengerjaan Tes Sesi 1 (2/2)",
    "Saat Pengerjaan Tes Sesi 2 (1/2)", "Saat Pengerjaan Tes Sesi 2 (2/2)",
    "Saat Mengisi Form Evaluasi (1/2)", "Saat Mengisi Form Evaluasi (2/2)",
    "Lain-lain (1/2)", "Lain-lain (2/2)",
  ];

  return (
    <div id="pdf-content" className={`p-8 bg-white ${isPreview ? 'shadow-2xl border-4 border-indigo-600' : 'border border-gray-300'}`}>
      {isPreview && <h2 className="text-xl font-bold mb-4 text-center text-indigo-700 non-printable">PRATINJAU DOKUMEN</h2>}
      
      <div className="text-center mb-6">
        <p className="font-bold text-sm">BADAN KEPEGAWAIAN NEGARA</p>
        <p className="text-xs">Jalan Mayor Jenderal Sutoyo Nomor 12, Cililitan, Kramat Jati, Jakarta Timur 13640</p>
        <p className="text-xs">Telepon (021) 8093008, Faksimile (021) 8090421</p>
        <p className="text-xs">Laman : www.bkn.go.id, Pos-el: humas@bkn.go.id</p>
        <hr className="my-2 border-t-2 border-black" />
      </div>

      <p className="text-center font-bold mb-6">BERITA ACARA PENYELENGGARAAN PROASN</p>

      <div className="text-sm space-y-1 mb-6">
        <p>Pada hari ini:</p>
        <p className="ml-4">Hari/Tanggal : {getDayAndDate(data.tanggalPelaksanaan)}</p>
        <p className="ml-4">Tempat : {data.tempat || '(Belum diisi)'}</p>
        <p className="ml-4">Instansi : {data.instansi || '(Belum diisi)'}</p>
      </div>

      <p className="text-sm mb-4 leading-relaxed">
        Telah dilaksanakan kegiatan Profiling ASN (ProASN) dengan tujuan untuk pemetaan potensi dan kompetensi ASN di instansi pemerintah.
        Kegiatan ini dilaksanakan dengan rincian sebagai berikut:
      </p>

      <p className="text-sm ml-4 mb-2">Dilaksanakan dalam jumlah sesi: {data.jumlahSesi}</p>
      <p className="text-sm ml-4 mb-4">Peserta yang mengikuti dengan rincian:</p>
      
      <table className="w-1/2 ml-4 text-sm border border-gray-500 mb-6">
        <thead>
          <tr className="bg-gray-100">
            <th className="border border-gray-500 px-2 py-1">No.</th>
            <th className="border border-gray-500 px-2 py-1">Sesi</th>
            <th className="border border-gray-500 px-2 py-1">Jumlah Peserta Hadir</th>
          </tr>
        </thead>
        <tbody>
          {data.detailSesi.map((d, index) => (
            <tr key={index}>
              <td className="border border-gray-500 px-2 py-1 text-center">{index + 1}</td>
              <td className="border border-gray-500 px-2 py-1 text-center">{d.sesi}</td>
              <td className="border border-gray-500 px-2 py-1 text-center">{d.jumlahHadir}</td>
            </tr>
          ))}
          <tr className="font-bold bg-gray-50">
            <td className="border border-gray-500 px-2 py-1 text-center" colSpan="2">TOTAL</td>
            <td className="border border-gray-500 px-2 py-1 text-center">{data.detailSesi.reduce((sum, d) => sum + parseInt(d.jumlahHadir || 0), 0)}</td>
          </tr>
        </tbody>
      </table>
      
      <p className="text-sm ml-4 mb-4">Daftar nama peserta yang hadir terlampir</p>

      <p className="text-sm ml-4 mb-2">Catatan selama pelaksanaan:</p>
      <ol className="text-sm list-decimal ml-8 mb-6">
        {data.catatan.map((c, index) => (
          <li key={index}>{c || `(${index + 1}. Belum diisi)`}</li>
        ))}
      </ol>

      {/* Tanda Tangan */}
      <div className="text-sm mt-8 flex justify-end">
        <div className="w-1/2 text-left">
          <p>{data.ttdInstansiKota || '(Kota Belum diisi)'}, {today}</p>
          <p className="font-bold mt-1 mb-16">Tim Penyelenggara ProASN BKN,</p>

          <p className="font-bold underline">{data.timPenyelenggaraNama || '(Nama BKN Belum Diisi)'}</p>
          <p>NIP {selectedPenyelenggara.nip || '(NIP BKN Belum Diisi)'}</p>
        </div>
      </div>
      
      <div className="text-sm mt-4 flex justify-end">
        <div className="w-1/2 text-left">
          <p className="font-bold mt-1 mb-16">{data.instansi || '(Instansi Belum Diisi)'},</p>

          <p className="font-bold underline">{data.pimpinanInstansiNama || '(Nama Pimpinan Belum Diisi)'}</p>
          <p>NIP {data.pimpinanInstansiNIP || '(NIP Pimpinan Belum Diisi)'}</p>
        </div>
      </div>

      {/* Dokumentasi */}
      <div className="mt-12 pt-8 border-t border-gray-300">
        <p className="text-center font-bold mb-6">DOKUMENTASI</p>
        <div className="text-sm space-y-1 mb-6">
          <p className="ml-4">Hari/Tanggal : {getDayAndDate(data.tanggalPelaksanaan)}</p>
          <p className="ml-4">Tempat : {data.tempat || '(Belum diisi)'}</p>
          <p className="ml-4">Instansi : {data.instansi || '(Belum diisi)'}</p>
        </div>

        <div className="grid grid-cols-2 gap-6 mt-6">
          {data.dokumentasi.map((base64Image, index) => (
            <div key={index} className="space-y-2">
              <p className="text-xs font-semibold">{documentationLabels[index]}</p>
              <div className="w-full h-48 border border-gray-300 flex items-center justify-center bg-gray-100 rounded-md overflow-hidden">
                {base64Image ? (
                  <img src={base64Image} alt={`Dokumentasi ${index + 1}`} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-gray-500 text-sm">Tidak ada foto</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      
      {/* Tanda Tangan Digital/Unggahan */}
      {data.signedDocument && (
        <div className="mt-12 pt-8 border-t border-gray-300 non-printable">
          <p className="text-center font-bold mb-4">DOKUMEN BERTANDA TANGAN (UNGGAHAN)</p>
          <p className="text-center text-xs text-green-700 mb-4">Dokumen final (PDF/Gambar) yang telah ditandatangani.</p>
          <div className="w-full h-96 border border-green-500 flex items-center justify-center bg-green-50 rounded-lg overflow-hidden">
            {data.signedDocument.startsWith('data:image') ? (
                <img src={data.signedDocument} alt="Dokumen Tertanda Tangan" className="w-full h-full object-contain" />
            ) : (
                <span className="text-green-800 font-medium">Dokumen Base64 terunggah (bukan gambar)</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};


const DashboardView = ({ summary, userId }) => (
  <div className="p-6">
    <h2 className="text-3xl font-extrabold text-gray-900 mb-6 border-b pb-2">Dasbor Laporan ProASN</h2>
    <p className="text-sm text-gray-500 mb-6">ID Pengguna Anda (Untuk Keamanan Data): <span className="font-mono text-xs p-1 bg-gray-100 rounded-md break-all">{userId || 'Menunggu Otentikasi...'}</span></p>

    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      <div className="bg-white p-6 rounded-xl shadow-lg border-l-4 border-indigo-500 transition-shadow hover:shadow-xl">
        <p className="text-sm font-medium text-gray-500">Total Laporan Tersimpan</p>
        <p className="mt-1 text-4xl font-semibold text-indigo-900">{summary.totalReports}</p>
      </div>
      <div className="bg-white p-6 rounded-xl shadow-lg border-l-4 border-green-500 transition-shadow hover:shadow-xl">
        <p className="text-sm font-medium text-gray-500">Total Peserta Profiling</p>
        <p className="mt-1 text-4xl font-semibold text-green-900">{summary.totalParticipants}</p>
      </div>
      <div className="bg-white p-6 rounded-xl shadow-lg border-l-4 border-yellow-500 transition-shadow hover:shadow-xl">
        <p className="text-sm font-medium text-gray-500">Jumlah Instansi Terlibat</p>
        <p className="mt-1 text-4xl font-semibold text-yellow-900">{summary.totalInstansi}</p>
      </div>
    </div>
  </div>
);

const FormView = ({ db, userId, onReportAdded }) => {
  const [report, setReport] = useState(initialReportState);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showPreview, setShowPreview] = useState(false);

  // Perbarui detail sesi saat jumlah sesi berubah
  useEffect(() => {
    const newDetailSesi = Array(report.jumlahSesi).fill(0).map((_, index) => {
      const existing = report.detailSesi.find(d => d.sesi === index + 1);
      return existing || { sesi: index + 1, jumlahHadir: 0 };
    });
    setReport(prev => ({ ...prev, detailSesi: newDetailSesi }));
  }, [report.jumlahSesi]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setReport(prev => ({ ...prev, [name]: value }));

    // Otomatis update NIP ketika nama penyelenggara BKN dipilih
    if (name === 'timPenyelenggaraNama') {
      const selected = MOCK_NAMA_PENYELENGGARA.find(p => p.name === value);
      if (selected) {
        setReport(prev => ({ ...prev, timPenyelenggaraNIP: selected.nip }));
      }
    }
  };

  const handleSesiChange = (index, value) => {
    const newDetailSesi = [...report.detailSesi];
    newDetailSesi[index].jumlahHadir = parseInt(value) || 0;
    setReport(prev => ({ ...prev, detailSesi: newDetailSesi }));
  };

  const handleCatatanChange = (index, value) => {
    const newCatatan = [...report.catatan];
    newCatatan[index] = value;
    setReport(prev => ({ ...prev, catatan: newCatatan }));
  };

  const handleDokumentasiChange = (index, base64Image) => {
    const newDokumentasi = [...report.dokumentasi];
    newDokumentasi[index] = base64Image;
    setReport(prev => ({ ...prev, dokumentasi: newDokumentasi }));
  };

  const handleIncrementSesi = () => {
    setReport(prev => ({ ...prev, jumlahSesi: Math.min(prev.jumlahSesi + 1, 5) })); // Batasi maksimal 5 sesi
  };

  const handleDecrementSesi = () => {
    setReport(prev => ({ ...prev, jumlahSesi: Math.max(prev.jumlahSesi - 1, 1) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!db || !userId) {
      setMessage('Sistem belum siap. Coba lagi.');
      return;
    }

    setIsLoading(true);
    setMessage('');
    
    // Validasi Sederhana
    if (!report.tanggalPelaksanaan || !report.tempat || !report.instansi) {
        setMessage('Harap lengkapi Tanggal, Tempat, dan Instansi.');
        setIsLoading(false);
        return;
    }

    try {
      const reportsColRef = collection(db, `/artifacts/${appId}/users/${userId}/proasn_reports`);
      await addDoc(reportsColRef, {
        ...report,
        createdAt: new Date(),
        userId: userId,
      });
      setMessage('Laporan berhasil disimpan! Anda bisa mengunduh PDF di tab "Manajemen Laporan".');
      setReport(initialReportState);
      onReportAdded();
    } catch (error) {
      console.error("Gagal menyimpan laporan:", error);
      setMessage(`Gagal menyimpan laporan: ${error.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      <h2 className="text-3xl font-extrabold text-gray-900 mb-6 border-b pb-2">Formulir Berita Acara ProASN</h2>
      
      {message && (
        <div className={`p-3 mb-4 rounded-lg text-sm ${message.includes('berhasil') ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
          {message}
        </div>
      )}

      {/* Pratinjau PDF di atas form */}
      {showPreview && (
        <div className="mb-8 p-4 bg-gray-100 rounded-xl">
          <ReportTemplate data={report} isPreview={true} />
          <div className="flex justify-center mt-4 non-printable">
            <button
              onClick={() => setShowPreview(false)}
              className="px-4 py-2 bg-red-600 text-white font-semibold rounded-lg shadow-md hover:bg-red-700 transition duration-150"
            >
              Tutup Pratinjau
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Bagian Mandatori */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-white rounded-xl shadow-md border-t-4 border-indigo-500">
          <div>
            <label htmlFor="tanggalPelaksanaan" className="block text-sm font-medium text-gray-700">Hari/Tanggal <span className="text-red-500">*</span></label>
            <input
              type="date"
              name="tanggalPelaksanaan"
              id="tanggalPelaksanaan"
              value={report.tanggalPelaksanaan}
              onChange={handleChange}
              className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border"
              required
            />
          </div>
          <div>
            <label htmlFor="tempat" className="block text-sm font-medium text-gray-700">Tempat <span className="text-red-500">*</span></label>
            <select
              name="tempat"
              id="tempat"
              value={report.tempat}
              onChange={handleChange}
              className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border bg-white"
              required
            >
              <option value="">Pilih Tempat</option>
              {MOCK_PLACES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="instansi" className="block text-sm font-medium text-gray-700">Instansi <span className="text-red-500">*</span></label>
            <select
              name="instansi"
              id="instansi"
              value={report.instansi}
              onChange={handleChange}
              className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border bg-white"
              required
            >
              <option value="">Pilih Instansi</option>
              {MOCK_INSTANSI.map(i => <option key={i} value={i}>{i}</option>)}
            </select>
          </div>
        </div>

        {/* Detail Sesi */}
        <div className="p-4 bg-white rounded-xl shadow-md">
          <div className="flex items-center justify-between mb-4">
            <label className="block text-lg font-semibold text-gray-700">Rincian Sesi & Peserta</label>
            <div className="flex space-x-2">
              <button type="button" onClick={handleDecrementSesi} className="p-2 bg-gray-200 rounded-full text-gray-700 hover:bg-gray-300 transition" disabled={report.jumlahSesi <= 1}>-</button>
              <span className="self-center font-bold text-lg">{report.jumlahSesi} Sesi</span>
              <button type="button" onClick={handleIncrementSesi} className="p-2 bg-gray-200 rounded-full text-gray-700 hover:bg-gray-300 transition" disabled={report.jumlahSesi >= 5}>+</button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {report.detailSesi.map((d, index) => (
              <div key={d.sesi} className="flex items-center space-x-2 p-3 border rounded-lg bg-gray-50">
                <label className="text-sm font-medium text-gray-700 whitespace-nowrap">Sesi {d.sesi} (Hadir):</label>
                <input
                  type="number"
                  min="0"
                  value={d.jumlahHadir}
                  onChange={(e) => handleSesiChange(index, e.target.value)}
                  className="w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-1.5 border text-right"
                  placeholder="Jumlah"
                />
              </div>
            ))}
          </div>
        </div>
        
        {/* Catatan Pelaksanaan */}
        <div className="p-4 bg-white rounded-xl shadow-md">
          <label className="block text-lg font-semibold text-gray-700 mb-4">Catatan Selama Pelaksanaan (Max 3)</label>
          <div className="space-y-3">
            {report.catatan.map((catatanItem, index) => (
              <div key={index} className="flex items-start space-x-2">
                <span className="mt-2 text-sm font-bold text-gray-600">{index + 1}.</span>
                <textarea
                  value={catatanItem}
                  onChange={(e) => handleCatatanChange(index, e.target.value)}
                  rows="2"
                  className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border"
                  placeholder={`Catatan ke-${index + 1}`}
                />
              </div>
            ))}
          </div>
        </div>
        
        {/* Tanda Tangan */}
        <div className="p-4 bg-white rounded-xl shadow-md grid grid-cols-1 md:grid-cols-2 gap-6">
            <h3 className="md:col-span-2 text-lg font-semibold text-gray-700 mb-2 border-b pb-2">Penandatangan Berita Acara</h3>
            
            {/* Tim BKN */}
            <div>
                <label htmlFor="timPenyelenggaraNama" className="block text-sm font-medium text-gray-700">Tim Penyelenggara ProASN BKN (Nama)</label>
                <select
                    name="timPenyelenggaraNama"
                    id="timPenyelenggaraNama"
                    value={report.timPenyelenggaraNama}
                    onChange={handleChange}
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border bg-white"
                >
                    {MOCK_NAMA_PENYELENGGARA.map(p => <option key={p.nip} value={p.name}>{p.name}</option>)}
                </select>
                <p className="mt-1 text-xs text-gray-500">NIP: {report.timPenyelenggaraNIP}</p>
            </div>
            
            {/* Instansi Pelaksana */}
            <div>
                <label htmlFor="pimpinanInstansiNama" className="block text-sm font-medium text-gray-700">Instansi (Nama Penandatangan)</label>
                <input
                    type="text"
                    name="pimpinanInstansiNama"
                    id="pimpinanInstansiNama"
                    value={report.pimpinanInstansiNama}
                    onChange={handleChange}
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border"
                    placeholder="Nama Pimpinan/Perwakilan Instansi"
                />
            </div>
            
            <div>
                <label htmlFor="pimpinanInstansiNIP" className="block text-sm font-medium text-gray-700">Instansi (NIP Penandatangan)</label>
                <input
                    type="text"
                    name="pimpinanInstansiNIP"
                    id="pimpinanInstansiNIP"
                    value={report.pimpinanInstansiNIP}
                    onChange={handleChange}
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border"
                    placeholder="NIP Penandatangan"
                />
            </div>

            <div>
                <label htmlFor="ttdInstansiKota" className="block text-sm font-medium text-gray-700">Kota Lokasi Tanda Tangan</label>
                <select
                    name="ttdInstansiKota"
                    id="ttdInstansiKota"
                    value={report.ttdInstansiKota}
                    onChange={handleChange}
                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-2 border bg-white"
                >
                    {MOCK_INSTANSI.map(i => <option key={i} value={i.split(' ')[0]}>{i.split(' ').slice(1).join(' ') || i}</option>)}
                    {MOCK_PLACES.map(t => <option key={t} value={t.split(' ')[0]}>{t.split(' ')[0]}</option>)}
                </select>
            </div>
        </div>

        {/* Dokumentasi */}
        <div className="p-4 bg-white rounded-xl shadow-md">
          <label className="block text-lg font-semibold text-gray-700 mb-4">DOKUMENTASI (Max 1MB per Foto)</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {report.dokumentasi.map((img, index) => (
              <ImageUploader
                key={index}
                label={`Foto ${index + 1}: ${['Registrasi (1)', 'Registrasi (2)', 'Sesi 1 (1)', 'Sesi 1 (2)', 'Sesi 2 (1)', 'Sesi 2 (2)', 'Evaluasi (1)', 'Evaluasi (2)', 'Lain-lain (1)', 'Lain-lain (2)'][index]}`}
                index={index}
                value={img}
                onChange={handleDokumentasiChange}
              />
            ))}
          </div>
        </div>


        <div className="flex justify-end space-x-4 pt-4 non-printable">
            <button
                type="button"
                onClick={() => setShowPreview(true)}
                className="px-6 py-3 bg-gray-500 text-white font-bold rounded-lg shadow-md hover:bg-gray-600 transition duration-150"
            >
                Pratinjau Dokumen
            </button>
            <button
                type="submit"
                disabled={isLoading}
                className="px-8 py-3 bg-indigo-600 text-white font-bold rounded-lg shadow-xl hover:bg-indigo-700 transition duration-150 disabled:bg-indigo-300"
            >
                {isLoading ? 'Menyimpan...' : 'Simpan Laporan'}
            </button>
        </div>
      </form>
    </div>
  );
};

const ReportsView = ({ db, userId, reports, onReportUpdated }) => {
  const [loadingAction, setLoadingAction] = useState(null);
  const [selectedReport, setSelectedReport] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Unggah Dokumen Bertanda Tangan
  const handleSignedDocUpload = async (e, reportId) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
        alert(`Ukuran file melebihi batas ${MAX_IMAGE_SIZE_MB}MB.`);
        return;
    }

    setLoadingAction(reportId);
    
    const reader = new FileReader();
    reader.onloadend = async () => {
      try {
        const docRef = doc(db, `/artifacts/${appId}/users/${userId}/proasn_reports`, reportId);
        await updateDoc(docRef, {
          signedDocument: reader.result, // Simpan sebagai Base64
        });
        alert("Dokumen bertanda tangan berhasil diunggah!");
      } catch (error) {
        console.error("Gagal mengunggah dokumen:", error);
        alert(`Gagal mengunggah: ${error.message}`);
      } finally {
        setLoadingAction(null);
        // Refresh laporan di App.jsx melalui onReportUpdated (trigger onSnapshot)
        onReportUpdated(); 
      }
    };
    reader.readAsDataURL(file);
  };
  
  // Hapus Laporan
  const handleDelete = async (reportId) => {
    if (!window.confirm("Apakah Anda yakin ingin menghapus laporan ini?")) return;
    setLoadingAction(reportId);
    try {
      const docRef = doc(db, `/artifacts/${appId}/users/${userId}/proasn_reports`, reportId);
      await deleteDoc(docRef);
      alert("Laporan berhasil dihapus.");
    } catch (error) {
      console.error("Gagal menghapus laporan:", error);
      alert(`Gagal menghapus: ${error.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  // Tampilkan Modal Pratinjau
  const handleOpenPreview = (report) => {
    setSelectedReport(report);
    setIsModalOpen(true);
  };
  
  // Download PDF
  const handleDownloadPDF = (report) => {
    setSelectedReport(report); // Set selected report for the template
    // Generate PDF menggunakan ReportTemplate di modal atau container tersembunyi
    generatePDF(report, 'pdf-content-modal');
  };

  return (
    <div className="p-6">
      <h2 className="text-3xl font-extrabold text-gray-900 mb-6 border-b pb-2">Manajemen Laporan Tersimpan</h2>
      
      {reports.length === 0 && <p className="text-center text-gray-500 py-10">Belum ada laporan yang tersimpan.</p>}

      <div className="space-y-4">
        {reports.map((report) => (
          <div key={report.id} className="bg-white p-5 rounded-xl shadow-lg border-l-4 border-violet-500 flex flex-col md:flex-row justify-between items-start md:items-center">
            <div className="mb-4 md:mb-0">
              <p className="text-xl font-bold text-violet-800">{report.instansi}</p>
              <p className="text-sm text-gray-600">Tanggal: {new Date(report.tanggalPelaksanaan).toLocaleDateString('id-ID')}</p>
              <p className="text-xs text-gray-500">ID Laporan: {report.id}</p>
              {report.signedDocument && (
                <span className="inline-flex items-center mt-2 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                  <svg className="-ml-0.5 mr-1.5 h-2 w-2 text-green-400" fill="currentColor" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg>
                  Dokumen Tertandatangani
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2 non-printable">
              <button
                onClick={() => handleOpenPreview(report)}
                className="px-3 py-1.5 text-sm bg-indigo-500 text-white rounded-lg hover:bg-indigo-600 transition"
              >
                Lihat Detail
              </button>
              <button
                onClick={() => handleDownloadPDF(report)}
                className="px-3 py-1.5 text-sm bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition"
              >
                Unduh PDF
              </button>

              <label className="relative inline-block cursor-pointer">
                <input
                  type="file"
                  accept="image/*, application/pdf" // Menerima gambar atau PDF
                  onChange={(e) => handleSignedDocUpload(e, report.id)}
                  className="hidden"
                  disabled={loadingAction === report.id}
                />
                <span className={`px-3 py-1.5 text-sm rounded-lg transition font-medium ${report.signedDocument ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-yellow-500 text-gray-800 hover:bg-yellow-600'}`}>
                  {loadingAction === report.id ? 'Mengunggah...' : report.signedDocument ? 'Ganti TTD' : 'Upload TTD'}
                </span>
              </label>

              <button
                onClick={() => handleDelete(report.id)}
                className="px-3 py-1.5 text-sm bg-red-500 text-white rounded-lg hover:bg-red-600 transition"
                disabled={loadingAction === report.id}
              >
                {loadingAction === report.id ? 'Menghapus...' : 'Hapus'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Modal Pratinjau/Print */}
      {isModalOpen && selectedReport && (
        <div className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto non-printable">
            <div id="pdf-content-modal">
                <ReportTemplate data={selectedReport} isPreview={false} />
            </div>
            <div className="sticky bottom-0 bg-white p-4 flex justify-center space-x-4 border-t shadow-inner non-printable">
              <button
                onClick={() => handleDownloadPDF(selectedReport)}
                className="px-6 py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition"
              >
                Unduh PDF
              </button>
              <button
                onClick={() => setIsModalOpen(false)}
                className="px-6 py-2 bg-gray-500 text-white font-semibold rounded-lg hover:bg-gray-600 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};


// --- KOMPONEN UTAMA APLIKASI ---

const App = () => {
  const { db, userId, isAuthReady } = useFirebase();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [reports, setReports] = useState([]);
  const [isLoadingReports, setIsLoadingReports] = useState(true);

  // 1. Ambil Data Laporan dari Firestore secara real-time
  useEffect(() => {
    if (!db || !isAuthReady || !userId) {
      setIsLoadingReports(true);
      return;
    }

    const reportsColRef = collection(db, `/artifacts/${appId}/users/${userId}/proasn_reports`);
    const q = query(reportsColRef);
    
    // onSnapshot untuk real-time update (MANDATORY)
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const fetchedReports = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        // Pastikan tanggal tetap string untuk format yang mudah
        tanggalPelaksanaan: doc.data().tanggalPelaksanaan || '',
      }));
      // Sort by creation date descending
      fetchedReports.sort((a, b) => (b.createdAt?.toDate() || 0) - (a.createdAt?.toDate() || 0));
      setReports(fetchedReports);
      setIsLoadingReports(false);
    }, (error) => {
      console.error("Gagal mengambil laporan real-time:", error);
      setIsLoadingReports(false);
    });

    return () => unsubscribe();
  }, [db, userId, isAuthReady]);

  // 2. Hitung Ringkasan untuk Dashboard
  const reportSummary = useMemo(() => {
    const totalParticipants = reports.reduce((sum, report) => {
      const reportParticipants = report.detailSesi.reduce((sesiSum, d) => sesiSum + parseInt(d.jumlahHadir || 0), 0);
      return sum + reportParticipants;
    }, 0);
    
    const instansiSet = new Set(reports.map(r => r.instansi).filter(Boolean));

    return {
      totalReports: reports.length,
      totalParticipants: totalParticipants,
      totalInstansi: instansiSet.size,
    };
  }, [reports]);

  // Fungsi untuk memicu onSnapshot setelah submit
  const handleReportAdded = () => {
    // Tidak perlu melakukan apa-apa karena onSnapshot akan memicu update.
    // Ini hanya untuk memastikan state di komponen induk terupdate jika diperlukan.
    console.log("Laporan Baru Ditambahkan, menunggu sinkronisasi Firestore...");
  };
  
  const handleReportUpdated = () => {
    // Sama seperti handleReportAdded
    console.log("Laporan Diperbarui, menunggu sinkronisasi Firestore...");
  };
  
  if (!isAuthReady) {
    return (
      <div className="flex justify-center items-center h-screen bg-gray-100">
        <div className="text-center p-8 bg-white rounded-lg shadow-xl">
          <p className="text-xl font-semibold text-indigo-600 animate-pulse">Memuat aplikasi dan otentikasi...</p>
          <p className="mt-2 text-sm text-gray-500">Mohon tunggu sebentar.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 font-sans">
      <div className="container mx-auto max-w-6xl">
        {/* Header dan Navigasi */}
        <nav className="bg-white shadow-lg sticky top-0 z-10">
          <div className="flex justify-between items-center p-4">
            <h1 className="text-2xl font-bold text-indigo-700">Aplikasi ProASN</h1>
          </div>
          <div className="flex border-b">
            {['dashboard', 'form', 'reports'].map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`py-3 px-6 text-sm font-medium transition-all ${
                  activeTab === tab
                    ? 'border-b-4 border-indigo-600 text-indigo-600 font-bold'
                    : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                {tab === 'dashboard' ? 'Dasbor' : tab === 'form' ? 'Formulir Pengisian' : 'Manajemen Laporan'}
              </button>
            ))}
          </div>
        </nav>

        {/* Konten Utama */}
        <main className="mt-4 p-4">
          {isLoadingReports && (
            <div className="text-center p-10">
              <p className="text-lg text-indigo-500">Mengambil data dari Firestore...</p>
            </div>
          )}
          
          {!isLoadingReports && (
            <>
              {activeTab === 'dashboard' && <DashboardView summary={reportSummary} userId={userId} />}
              {activeTab === 'form' && <FormView db={db} userId={userId} onReportAdded={handleReportAdded} />}
              {activeTab === 'reports' && <ReportsView db={db} userId={userId} reports={reports} onReportUpdated={handleReportUpdated} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
