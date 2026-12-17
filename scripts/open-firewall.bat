@echo off
chcp 65001 >nul
title MedCore / Manzouma — فتح منفذ الشبكة المحلية (Port 3000)

:: التحقق من صلاحيات المسؤول (Administrator)
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo.
  echo [!] يرجى تشغيل هذا الملف كمسؤول ^(Run as administrator^).
  echo     اضغط بالزر الأيمن على الملف واختر "Run as administrator".
  echo.
  pause
  exit /b 1
)

set PORT=3000
set RULE_NAME=MedCore Manzouma LAN (TCP %PORT%)

echo.
echo جاري فتح المنفذ TCP %PORT% في Windows Firewall للشبكة المحلية...
netsh advfirewall firewall delete rule name="%RULE_NAME%" >nul 2>&1
netsh advfirewall firewall add rule name="%RULE_NAME%" dir=in action=allow protocol=TCP localport=%PORT% profile=private,domain

if %errorlevel% equ 0 (
  echo.
  echo [OK] تم فتح المنفذ %PORT% بنجاح على الشبكة المحلية ^(Private / Domain^).
  echo      يمكن لأجهزة الأطباء والاستقبال والموبايل الاتصال بالخادم الآن.
) else (
  echo.
  echo [ERROR] تعذر إضافة قاعدة جدار الحماية. تأكد من تفعيل خدمة Windows Defender Firewall.
)

echo.
pause
