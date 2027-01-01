cmake_minimum_required(VERSION 3.16)
project(duos_vision_app C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)

if(NOT DEFINED ENV{MILKV_DUO_SDK})
  message(FATAL_ERROR "MILKV_DUO_SDK environment variable must point to Milk-V Duo Buildroot SDK V2")
endif()

set(CVI_SDK_DIR "$ENV{MILKV_DUO_SDK}/cvi_mpi" CACHE PATH "Sophgo CVI Media SDK V2")


include_directories(
  ${CVI_SDK_DIR}/include
  ${CVI_SDK_DIR}/include/linux
  ${CVI_SDK_DIR}/include/isp/cv181x

)

link_directories(
  ${CVI_SDK_DIR}/lib

)

add_executable(duos_vision_app main.c)
target_compile_options(duos_vision_app PRIVATE -O2 -Wall -Wextra)
target_link_libraries(duos_vision_app
  -Wl,--start-group
  ${CVI_SDK_DIR}/lib/libsns_ov5647.a
  sys
  vi
  isp
  isp_algo
  ae
  awb
  vpss
  vo
  venc
  rgn
  -Wl,--end-group

  pthread
  m
)
