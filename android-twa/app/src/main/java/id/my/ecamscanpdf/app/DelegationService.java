// Copyright 2020 Google Inc. All Rights Reserved.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package id.my.ecamscanpdf.app;

/**
 * DelegationService — meneruskan izin runtime Android (kamera, mikrofon,
 * file) ke Chrome / TWA sehingga izin yang sudah diberikan user bersifat
 * persisten seperti aplikasi native.
 *
 * androidbrowserhelper 2.x menyediakan delegasi izin melalui
 * DelegationService bawaan yang sudah menangani kamera, mikrofon, dan
 * notifikasi. Kelas ini cukup di-extend tanpa override tambahan; yang
 * penting adalah deklarasi <uses-permission> dan <service exported="true">
 * di AndroidManifest.xml.
 */
public class DelegationService extends
        com.google.androidbrowserhelper.trusted.DelegationService {

    @Override
    public void onCreate() {
        super.onCreate();
    }
}
